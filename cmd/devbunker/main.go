package main

import (
	"context"
	"crypto/ed25519"
	"crypto/rand"
	"encoding/pem"
	"errors"
	"flag"
	"fmt"
	"log"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
	"syscall"
	"time"

	"golang.org/x/crypto/ssh"

	"github.com/Raul894123/DevBunker/internal/auth"
	"github.com/Raul894123/DevBunker/internal/blob"
	"github.com/Raul894123/DevBunker/internal/config"
	"github.com/Raul894123/DevBunker/internal/git"
	"github.com/Raul894123/DevBunker/internal/server"
	"github.com/Raul894123/DevBunker/internal/storage"
	"github.com/Raul894123/DevBunker/web"
)

const version = "0.5.0"

func main() {
	if len(os.Args) < 2 {
		runServe(os.Args[1:])
		return
	}

	switch os.Args[1] {
	case "init":
		runInit(os.Args[2:])
	case "serve":
		runServe(os.Args[2:])
	case "db":
		runDB(os.Args[2:])
	case "version", "--version", "-v":
		fmt.Printf("DevBunker v%s (Sovereign Self-Hosted E2EE Messenger & Git Forge | Zero Telemetry)\n", version)
	case "help", "--help", "-h":
		printUsage()
	default:
		runServe(os.Args[1:])
	}
}

func printUsage() {
	fmt.Println(`DevBunker - Sovereign Self-Hosted E2EE Team Messenger & Local Git Forge

Usage:
  devbunker init [--config devbunker.toml]
      Generate default configuration, local data directories, and Ed25519 host keys.

  devbunker serve [--config devbunker.toml] [--port 8080] [--data-dir ./data]
      Launch the embedded Web UI, E2EE WebSocket relay, and Local Git HTTP/SSH server.

  devbunker db switch --from <sqlite://... | postgres://...> --to <sqlite://... | postgres://...>
      Stream and verify all users, E2EE device keys, channels, repos, and ciphertexts between SQLite and PostgreSQL.

  devbunker version
      Print DevBunker version information.`)
}

func runInit(args []string) {
	fs := flag.NewFlagSet("init", flag.ExitOnError)
	cfgPath := fs.String("config", "devbunker.toml", "Path to configuration file")
	_ = fs.Parse(args)

	if _, err := os.Stat(*cfgPath); err == nil {
		fmt.Printf("[ok] Configuration already exists at %s\n", *cfgPath)
	} else {
		if err := config.WriteDefaultTOML(*cfgPath); err != nil {
			log.Fatalf("failed to write config: %v", err)
		}
		fmt.Printf("[ok] Generated configuration file: %s\n", *cfgPath)
	}

	cfg, err := config.Load(*cfgPath)
	if err != nil {
		log.Fatalf("failed to load config: %v", err)
	}

	for _, dir := range []string{cfg.Server.DataDir, cfg.Git.ReposDir, cfg.Media.LocalDir} {
		if err := os.MkdirAll(dir, 0o755); err != nil {
			log.Fatalf("create directory %s: %v", dir, err)
		}
	}
	if err := ensureSSHHostKey(cfg.Git.SSHHostKey); err != nil {
		log.Fatalf("generate SSH host key: %v", err)
	}
	fmt.Printf("[ok] Initialized data directories in %s\n", cfg.Server.DataDir)
	fmt.Printf("[ok] Ready! Start your node with: devbunker serve --config %s\n", *cfgPath)
}

func runServe(args []string) {
	fs := flag.NewFlagSet("serve", flag.ExitOnError)
	cfgPath := fs.String("config", "devbunker.toml", "Path to configuration file")
	portFlag := fs.Int("port", 0, "Override HTTP port")
	dataDirFlag := fs.String("data-dir", "", "Override base data directory")
	_ = fs.Parse(args)

	cfg, err := config.Load(*cfgPath)
	if err != nil {
		log.Fatalf("configuration error: %v", err)
	}
	if *portFlag > 0 {
		cfg.Server.HTTPPort = *portFlag
	}
	if *dataDirFlag != "" {
		cfg.Server.DataDir = *dataDirFlag
		cfg.Git.ReposDir = filepath.Join(*dataDirFlag, "repos")
		cfg.Git.SSHHostKey = filepath.Join(*dataDirFlag, "ssh", "devbunker_ed25519")
		cfg.Database.SQLitePath = filepath.Join(*dataDirFlag, "devbunker.db")
		cfg.Media.LocalDir = filepath.Join(*dataDirFlag, "blobs")
		cfg.Security.TokenSecretPath = filepath.Join(*dataDirFlag, "auth.secret")
	}

	for _, dir := range []string{cfg.Server.DataDir, cfg.Git.ReposDir, cfg.Media.LocalDir} {
		_ = os.MkdirAll(dir, 0o755)
	}

	store, err := storage.Open(
		cfg.Database.Driver,
		cfg.Database.SQLitePath,
		cfg.Database.PostgresDSN,
		cfg.Database.MaxOpenConns,
	)
	if err != nil {
		log.Fatalf("database open error: %v", err)
	}
	defer store.Close()

	rootCtx, stopRoot := context.WithCancel(context.Background())
	defer stopRoot()

	if err := store.Migrate(rootCtx); err != nil {
		log.Fatalf("database migration error: %v", err)
	}

	var forge *git.Forge
	if cfg.Git.Enabled {
		forge = git.NewForge(cfg.Git.ReposDir)
	}

	blobStore, err := blob.Open(cfg.Media)
	if err != nil {
		log.Fatalf("media blob store error: %v", err)
	}

	tokens, err := auth.LoadOrCreateTokenManager(cfg.Security.TokenSecretPath, 7*24*time.Hour)
	if err != nil {
		log.Fatalf("token manager error: %v", err)
	}

	webFS, err := web.DistFS()
	if err != nil {
		log.Fatalf("embedded web UI error: %v", err)
	}

	srv := server.New(cfg, store, forge, blobStore, tokens, webFS)
	addr := fmt.Sprintf("%s:%d", cfg.Server.Host, cfg.Server.HTTPPort)
	httpServer := &http.Server{
		Addr:              addr,
		Handler:           srv.Handler(),
		ReadHeaderTimeout: 10 * time.Second,
	}

	if cfg.Git.Enabled && cfg.Git.SSHEnabled {
		if err := ensureSSHHostKey(cfg.Git.SSHHostKey); err != nil {
			log.Printf("[warn] could not ensure SSH host key: %v", err)
		} else {
			sshAddr := fmt.Sprintf("%s:%d", cfg.Server.Host, cfg.Git.SSHPort)
			sshSrv, err := git.NewSSHServer(sshAddr, cfg.Git.SSHHostKey, forge, store)
			if err != nil {
				log.Printf("[warn] SSH Git server setup error: %v", err)
			} else {
				go func() {
					if err := sshSrv.ListenAndServe(rootCtx); err != nil {
						log.Printf("[warn] SSH Git server stopped cleanly or port busy: %v", err)
					}
				}()
			}
		}
	}

	go func() {
		sigCh := make(chan os.Signal, 1)
		signal.Notify(sigCh, syscall.SIGINT, syscall.SIGTERM)
		<-sigCh
		fmt.Println("\n[devbunker] Shutting down cleanly...")
		stopRoot()
		shutCtx, cancel := context.WithTimeout(context.Background(), 8*time.Second)
		defer cancel()
		_ = httpServer.Shutdown(shutCtx)
	}()

	fmt.Printf("================================================================\n")
	fmt.Printf("  DEVBUNKER // v%s - SOVEREIGN E2EE & GIT FORGE NODE\n", version)
	fmt.Printf("  HTTP / UI    : http://localhost:%d (bind %s)\n", cfg.Server.HTTPPort, addr)
	if cfg.Git.Enabled && cfg.Git.SSHEnabled {
		fmt.Printf("  GIT SSH      : ssh://git@localhost:%d/<repo>.git\n", cfg.Git.SSHPort)
	}
	fmt.Printf("  DB ENGINE    : %s | MEDIA: %s | AIR-GAPPED: %v\n",
		store.DriverName(), cfg.Media.Driver, cfg.Server.AirGapped)
	fmt.Printf("  TELEMETRY    : 0.0 KB (DISABLED PERMANENTLY)\n")
	fmt.Printf("================================================================\n")

	if err := httpServer.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
		log.Fatalf("http server error: %v", err)
	}
}

func runDB(args []string) {
	if len(args) == 0 || args[0] != "switch" {
		log.Fatalf("usage: devbunker db switch --from <uri> --to <uri>")
	}
	fs := flag.NewFlagSet("db switch", flag.ExitOnError)
	fromURI := fs.String("from", "", "Source database URI (sqlite://... or postgres://...)")
	toURI := fs.String("to", "", "Target database URI (sqlite://... or postgres://...)")
	_ = fs.Parse(args[1:])

	if *fromURI == "" || *toURI == "" {
		log.Fatalf("both --from and --to URIs are required")
	}

	ctx := context.Background()
	src, err := storage.OpenDSN(*fromURI)
	if err != nil {
		log.Fatalf("open source database: %v", err)
	}
	defer src.Close()

	dst, err := storage.OpenDSN(*toURI)
	if err != nil {
		log.Fatalf("open destination database: %v", err)
	}
	defer dst.Close()

	fmt.Printf("[1/3] Exporting snapshot from %s...\n", src.DriverName())
	snap, err := src.ExportSnapshot(ctx)
	if err != nil {
		log.Fatalf("export snapshot failed: %v", err)
	}
	fmt.Printf("      Users: %d | Devices: %d | Channels: %d | Repos: %d | Ciphertexts: %d\n",
		len(snap.Users), len(snap.Devices), len(snap.Channels), len(snap.Repositories), len(snap.Messages))
	fmt.Printf("      Source Ciphertext SHA-256: %s\n", snap.CiphertextSHA256)

	fmt.Printf("[2/3] Streaming & verifying into %s...\n", dst.DriverName())
	if err := dst.ImportSnapshot(ctx, snap); err != nil {
		log.Fatalf("import snapshot failed: %v", err)
	}
	fmt.Printf("[3/3] Engine switch complete! SHA-256 ciphertext integrity verified.\n")
}

func ensureSSHHostKey(path string) error {
	if _, err := os.Stat(path); err == nil {
		return nil
	}
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		return err
	}
	_, priv, err := ed25519.GenerateKey(rand.Reader)
	if err != nil {
		return err
	}
	pemBlock, err := ssh.MarshalPrivateKey(priv, "devbunker-host-key")
	if err != nil {
		return err
	}
	return os.WriteFile(path, pem.EncodeToMemory(pemBlock), 0o600)
}
