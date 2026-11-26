package git

import (
	"context"
	"errors"
	"fmt"
	"io"
	"log"
	"net"
	"os"
	"os/exec"
	"strings"

	"golang.org/x/crypto/ssh"

	"github.com/Raul894123/DevBunker/internal/storage"
)

// SSHServer provides an embedded pure-Go SSH transport for git clone / fetch / push.
type SSHServer struct {
	addr    string
	hostKey ssh.Signer
	forge   *Forge
	store   storage.Store
	ln      net.Listener
}

func NewSSHServer(addr, hostKeyPath string, forge *Forge, store storage.Store) (*SSHServer, error) {
	pemBytes, err := os.ReadFile(hostKeyPath)
	if err != nil {
		return nil, fmt.Errorf("read ssh host key %s: %w", hostKeyPath, err)
	}
	signer, err := ssh.ParsePrivateKey(pemBytes)
	if err != nil {
		return nil, fmt.Errorf("parse ssh host key: %w", err)
	}
	return &SSHServer{
		addr:    addr,
		hostKey: signer,
		forge:   forge,
		store:   store,
	}, nil
}

func (s *SSHServer) ListenAndServe(ctx context.Context) error {
	cfg := &ssh.ServerConfig{
		PublicKeyCallback: func(conn ssh.ConnMetadata, key ssh.PublicKey) (*ssh.Permissions, error) {
			fp := ssh.FingerprintSHA256(key)
			rec, err := s.store.GetSSHKeyByFingerprint(ctx, fp)
			if err != nil {
				return nil, errors.New("unknown SSH public key")
			}
			return &ssh.Permissions{
				Extensions: map[string]string{
					"user_id":  rec.UserID,
					"username": rec.Username,
				},
			}, nil
		},
	}
	cfg.AddHostKey(s.hostKey)

	ln, err := net.Listen("tcp", s.addr)
	if err != nil {
		return err
	}
	s.ln = ln

	go func() {
		<-ctx.Done()
		_ = ln.Close()
	}()

	for {
		tcpConn, err := ln.Accept()
		if err != nil {
			if ctx.Err() != nil || errors.Is(err, net.ErrClosed) {
				return nil
			}
			continue
		}
		go s.handleConn(ctx, tcpConn, cfg)
	}
}

func (s *SSHServer) Close() error {
	if s.ln != nil {
		return s.ln.Close()
	}
	return nil
}

func (s *SSHServer) handleConn(ctx context.Context, netConn net.Conn, cfg *ssh.ServerConfig) {
	defer netConn.Close()
	sshConn, chans, reqs, err := ssh.NewServerConn(netConn, cfg)
	if err != nil {
		return
	}
	defer sshConn.Close()
	go ssh.DiscardRequests(reqs)

	username := ""
	if sshConn.Permissions != nil {
		username = sshConn.Permissions.Extensions["username"]
	}

	for newCh := range chans {
		if newCh.ChannelType() != "session" {
			_ = newCh.Reject(ssh.UnknownChannelType, "only session channels are supported")
			continue
		}
		ch, requests, err := newCh.Accept()
		if err != nil {
			continue
		}
		go s.handleSession(ctx, ch, requests, username)
	}
}

func (s *SSHServer) handleSession(ctx context.Context, ch ssh.Channel, requests <-chan *ssh.Request, username string) {
	defer ch.Close()

	for req := range requests {
		if req.Type != "exec" {
			if req.WantReply {
				_ = req.Reply(false, nil)
			}
			continue
		}
		if len(req.Payload) < 4 {
			if req.WantReply {
				_ = req.Reply(false, nil)
			}
			return
		}
		cmdLine := string(req.Payload[4:])
		verb, slug, ok := parseGitSSHCommand(cmdLine)
		if !ok {
			if req.WantReply {
				_ = req.Reply(false, nil)
			}
			_, _ = io.WriteString(ch.Stderr(), "DevBunker SSH: only git-upload-pack and git-receive-pack are allowed.\n")
			return
		}

		repoPath, err := s.forge.RepoPath(slug)
		if err != nil {
			if req.WantReply {
				_ = req.Reply(false, nil)
			}
			return
		}
		if _, err := s.store.GetRepositoryBySlug(ctx, slug); err != nil {
			if req.WantReply {
				_ = req.Reply(false, nil)
			}
			_, _ = fmt.Fprintf(ch.Stderr(), "DevBunker SSH: repository %q does not exist.\n", slug)
			return
		}

		if req.WantReply {
			_ = req.Reply(true, nil)
		}

		subCmd := strings.TrimPrefix(verb, "git-")
		cmd := exec.CommandContext(ctx, "git", subCmd, repoPath)
		cmd.Stdin = ch
		cmd.Stdout = ch
		cmd.Stderr = ch.Stderr()

		exitCode := uint32(0)
		if err := cmd.Run(); err != nil {
			log.Printf("[ssh-git] %s failed on %s: %v", verb, slug, err)
			exitCode = 1
		} else if verb == "git-receive-pack" {
			_ = s.store.TouchRepositoryUpdated(ctx, slug, 0)
			s.forge.emitLatestPush(ctx, slug, username, "ssh")
		}

		statusPayload := []byte{byte(exitCode >> 24), byte(exitCode >> 16), byte(exitCode >> 8), byte(exitCode)}
		_, _ = ch.SendRequest("exit-status", false, statusPayload)
		return
	}
}

func parseGitSSHCommand(cmdLine string) (verb string, slug string, ok bool) {
	parts := strings.SplitN(strings.TrimSpace(cmdLine), " ", 2)
	if len(parts) != 2 {
		return "", "", false
	}
	verb = parts[0]
	if verb != "git-upload-pack" && verb != "git-receive-pack" {
		return "", "", false
	}
	rawTarget := strings.Trim(parts[1], "'\"")
	rawTarget = strings.TrimPrefix(rawTarget, "/")
	rawTarget = strings.TrimPrefix(rawTarget, "git/")
	rawTarget = strings.TrimSuffix(rawTarget, ".git")
	if !validSlugRe.MatchString(strings.ToLower(rawTarget)) {
		return "", "", false
	}
	return verb, strings.ToLower(rawTarget), true
}

// ParseAuthorizedPublicKey validates an OpenSSH public key line and returns its normalized key + SHA256 fingerprint.
func ParseAuthorizedPublicKey(raw string) (normalized string, fingerprint string, err error) {
	pubKey, comment, _, _, err := ssh.ParseAuthorizedKey([]byte(strings.TrimSpace(raw)))
	if err != nil {
		return "", "", fmt.Errorf("invalid OpenSSH public key: %w", err)
	}
	marshaled := strings.TrimSpace(string(ssh.MarshalAuthorizedKey(pubKey)))
	if comment != "" {
		marshaled += " " + comment
	}
	return marshaled, ssh.FingerprintSHA256(pubKey), nil
}
