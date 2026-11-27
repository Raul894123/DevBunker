package git

import (
	"bytes"
	"compress/gzip"
	"context"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"os/exec"
	"path"
	"path/filepath"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"
)

var validSlugRe = regexp.MustCompile(`^[a-z0-9][a-z0-9-_]{1,38}$`)

var (
	ErrInvalidSlug    = errors.New("invalid repository slug")
	ErrInvalidPath    = errors.New("invalid repository file path")
	ErrRepoMissing    = errors.New("bare repository not found on disk")
	ErrMergeConflict  = errors.New("merge conflict")
	ErrNothingToMerge = errors.New("source branch has no new commits to merge")
)

type BranchDiffResult struct {
	SourceBranch string       `json:"source_branch"`
	TargetBranch string       `json:"target_branch"`
	AheadCount   int          `json:"ahead_count"`
	Stat         string       `json:"stat"`
	Patch        string       `json:"patch"`
	Commits      []CommitInfo `json:"commits"`
}

type BranchInfo struct {
	Name      string `json:"name"`
	ShortSHA  string `json:"short_sha"`
	UpdatedAt int64  `json:"updated_at"`
}

type TreeEntry struct {
	Name string `json:"name"`
	Path string `json:"path"`
	Type string `json:"type"` // "tree" or "blob"
	Mode string `json:"mode"`
	Size int64  `json:"size"`
}

type CommitInfo struct {
	SHA         string `json:"sha"`
	ShortSHA    string `json:"short_sha"`
	Branch      string `json:"branch,omitempty"`
	AuthorName  string `json:"author_name"`
	AuthorEmail string `json:"author_email"`
	Timestamp   int64  `json:"timestamp"`
	Subject     string `json:"subject"`
	Body        string `json:"body,omitempty"`
	Patch       string `json:"patch,omitempty"`
}

type DirectCommitRequest struct {
	RepoSlug    string
	Branch      string
	FilePath    string
	Content     string
	Mode        string // "file" or "patch"
	Message     string
	AuthorName  string
	AuthorEmail string
}

type PushNotification struct {
	RepoSlug   string      `json:"repo_slug"`
	Branch     string      `json:"branch"`
	PushedBy   string      `json:"pushed_by"`
	Via        string      `json:"via"` // "chat", "http", "ssh"
	HeadCommit *CommitInfo `json:"head_commit,omitempty"`
}

// Forge manages local bare Git repositories, atomic chat-to-branch commits, and Smart HTTP transport.
type Forge struct {
	reposDir string
	muByRepo sync.Map // slug -> *sync.Mutex
	OnPush   func(ev PushNotification)
}

func NewForge(reposDir string) *Forge {
	_ = os.MkdirAll(reposDir, 0o755)
	return &Forge{reposDir: reposDir}
}

func (f *Forge) repoLock(slug string) *sync.Mutex {
	val, _ := f.muByRepo.LoadOrStore(strings.ToLower(slug), &sync.Mutex{})
	return val.(*sync.Mutex)
}

func (f *Forge) RepoPath(slug string) (string, error) {
	slug = strings.ToLower(strings.TrimSuffix(strings.TrimSpace(slug), ".git"))
	if !validSlugRe.MatchString(slug) {
		return "", ErrInvalidSlug
	}
	return filepath.Join(f.reposDir, slug+".git"), nil
}

// InitBare creates a new bare Git repository with the specified default branch.
func (f *Forge) InitBare(ctx context.Context, slug, defaultBranch string) error {
	repoPath, err := f.RepoPath(slug)
	if err != nil {
		return err
	}
	if defaultBranch == "" {
		defaultBranch = "main"
	}
	if err := os.MkdirAll(repoPath, 0o755); err != nil {
		return err
	}

	if _, err := runGit(ctx, repoPath, nil, nil, "init", "--bare"); err != nil {
		return fmt.Errorf("git init --bare: %w", err)
	}
	_, _ = runGit(ctx, repoPath, nil, nil, "symbolic-ref", "HEAD", "refs/heads/"+defaultBranch)
	_, _ = runGit(ctx, repoPath, nil, nil, "config", "http.receivepack", "true")
	return nil
}

// CommitDirect atomically commits a file or unified patch directly onto a bare repository branch
// using an isolated temporary GIT_INDEX_FILE (zero working tree required).
func (f *Forge) CommitDirect(ctx context.Context, req DirectCommitRequest) (*CommitInfo, error) {
	repoPath, err := f.RepoPath(req.RepoSlug)
	if err != nil {
		return nil, err
	}
	if _, err := os.Stat(repoPath); err != nil {
		return nil, ErrRepoMissing
	}

	branch := sanitizeRefName(req.Branch)
	if branch == "" {
		branch = "main"
	}
	msg := strings.TrimSpace(req.Message)
	if msg == "" {
		msg = "Commit from DevBunker E2EE chat"
	}
	authorName := strings.TrimSpace(req.AuthorName)
	if authorName == "" {
		authorName = "devbunker"
	}
	authorEmail := strings.TrimSpace(req.AuthorEmail)
	if authorEmail == "" {
		authorEmail = authorName + "@devbunker.local"
	}

	mu := f.repoLock(req.RepoSlug)
	mu.Lock()
	defer mu.Unlock()

	tmpFile, err := os.CreateTemp("", "devbunker-git-idx-*")
	if err != nil {
		return nil, err
	}
	tmpIdxPath := tmpFile.Name()
	_ = tmpFile.Close()
	_ = os.Remove(tmpIdxPath) // Git creates a fresh index file when it does not exist yet
	defer os.Remove(tmpIdxPath)

	env := []string{
		"GIT_INDEX_FILE=" + tmpIdxPath,
		"GIT_AUTHOR_NAME=" + authorName,
		"GIT_AUTHOR_EMAIL=" + authorEmail,
		"GIT_COMMITTER_NAME=" + authorName,
		"GIT_COMMITTER_EMAIL=" + authorEmail,
	}

	// Determine parent commit (target branch, or HEAD if creating a new branch)
	parentSHA := ""
	if out, err := runGit(ctx, repoPath, env, nil, "rev-parse", "--verify", "refs/heads/"+branch); err == nil {
		parentSHA = strings.TrimSpace(out)
	} else if out, err := runGit(ctx, repoPath, env, nil, "rev-parse", "--verify", "HEAD"); err == nil {
		parentSHA = strings.TrimSpace(out)
	}

	if parentSHA != "" {
		if _, err := runGit(ctx, repoPath, env, nil, "read-tree", parentSHA); err != nil {
			return nil, fmt.Errorf("git read-tree: %w", err)
		}
	}

	if req.Mode == "patch" {
		patchTmp, err := os.CreateTemp("", "devbunker-patch-*.diff")
		if err != nil {
			return nil, err
		}
		patchPath := patchTmp.Name()
		patchContent := req.Content
		if !strings.HasSuffix(patchContent, "\n") {
			patchContent += "\n"
		}
		_, _ = patchTmp.WriteString(patchContent)
		_ = patchTmp.Close()
		defer os.Remove(patchPath)

		if _, err := runGit(ctx, repoPath, env, nil, "apply", "--cached", patchPath); err != nil {
			return nil, fmt.Errorf("git apply patch failed (ensure target files match branch %s): %w", branch, err)
		}
	} else {
		cleanPath, err := sanitizeRepoFilePath(req.FilePath)
		if err != nil {
			return nil, err
		}
		blobOut, err := runGit(ctx, repoPath, env, strings.NewReader(req.Content), "hash-object", "-w", "--stdin")
		if err != nil {
			return nil, fmt.Errorf("git hash-object: %w", err)
		}
		blobSHA := strings.TrimSpace(blobOut)
		cacheInfo := fmt.Sprintf("100644,%s,%s", blobSHA, cleanPath)
		if _, err := runGit(ctx, repoPath, env, nil, "update-index", "--add", "--cacheinfo", cacheInfo); err != nil {
			return nil, fmt.Errorf("git update-index: %w", err)
		}
	}

	treeOut, err := runGit(ctx, repoPath, env, nil, "write-tree")
	if err != nil {
		return nil, fmt.Errorf("git write-tree: %w", err)
	}
	treeSHA := strings.TrimSpace(treeOut)

	commitArgs := []string{"commit-tree", treeSHA}
	if parentSHA != "" {
		commitArgs = append(commitArgs, "-p", parentSHA)
	}
	commitArgs = append(commitArgs, "-m", msg)

	commitOut, err := runGit(ctx, repoPath, env, nil, commitArgs...)
	if err != nil {
		return nil, fmt.Errorf("git commit-tree: %w", err)
	}
	commitSHA := strings.TrimSpace(commitOut)

	if _, err := runGit(ctx, repoPath, nil, nil, "update-ref", "refs/heads/"+branch, commitSHA); err != nil {
		return nil, fmt.Errorf("git update-ref: %w", err)
	}
	if parentSHA == "" {
		_, _ = runGit(ctx, repoPath, nil, nil, "symbolic-ref", "HEAD", "refs/heads/"+branch)
	}

	detail, err := f.GetCommitDetail(ctx, req.RepoSlug, commitSHA)
	if err != nil {
		detail = &CommitInfo{
			SHA:         commitSHA,
			ShortSHA:    shortHash(commitSHA),
			Branch:      branch,
			AuthorName:  authorName,
			AuthorEmail: authorEmail,
			Timestamp:   time.Now().Unix(),
			Subject:     msg,
		}
	} else {
		detail.Branch = branch
	}

	if f.OnPush != nil {
		f.OnPush(PushNotification{
			RepoSlug:   strings.ToLower(req.RepoSlug),
			Branch:     branch,
			PushedBy:   authorName,
			Via:        "chat",
			HeadCommit: detail,
		})
	}
	return detail, nil
}

func (f *Forge) ListBranches(ctx context.Context, slug string) ([]BranchInfo, error) {
	repoPath, err := f.RepoPath(slug)
	if err != nil {
		return nil, err
	}
	out, err := runGit(ctx, repoPath, nil, nil, "for-each-ref", "--sort=-committerdate", "--format=%(refname:short)|%(objectname:short)|%(committerdate:unix)", "refs/heads/")
	if err != nil {
		return []BranchInfo{}, nil
	}
	lines := strings.Split(strings.TrimSpace(out), "\n")
	res := make([]BranchInfo, 0, len(lines))
	for _, line := range lines {
		if line == "" {
			continue
		}
		parts := strings.SplitN(line, "|", 3)
		if len(parts) < 3 {
			continue
		}
		ts, _ := strconv.ParseInt(parts[2], 10, 64)
		res = append(res, BranchInfo{
			Name:      parts[0],
			ShortSHA:  parts[1],
			UpdatedAt: ts,
		})
	}
	return res, nil
}

func (f *Forge) ListTree(ctx context.Context, slug, ref, subPath string) ([]TreeEntry, error) {
	repoPath, err := f.RepoPath(slug)
	if err != nil {
		return nil, err
	}
	if ref == "" {
		ref = "HEAD"
	}
	target := ref
	subPath = strings.Trim(strings.ReplaceAll(subPath, "\\", "/"), "/")
	if subPath != "" {
		cleanSub, err := sanitizeRepoFilePath(subPath)
		if err != nil {
			return nil, err
		}
		target = ref + ":" + cleanSub
	}

	out, err := runGit(ctx, repoPath, nil, nil, "ls-tree", "-l", target)
	if err != nil {
		// Empty unborn repository returns empty slice cleanly
		return []TreeEntry{}, nil
	}

	var entries []TreeEntry
	for _, line := range strings.Split(strings.TrimSpace(out), "\n") {
		if line == "" {
			continue
		}
		tabIdx := strings.IndexByte(line, '\t')
		if tabIdx < 0 {
			continue
		}
		meta := strings.Fields(line[:tabIdx])
		name := line[tabIdx+1:]
		if len(meta) < 4 {
			continue
		}
		size, _ := strconv.ParseInt(meta[3], 10, 64)
		entryPath := name
		if subPath != "" {
			entryPath = subPath + "/" + name
		}
		entries = append(entries, TreeEntry{
			Name: name,
			Path: entryPath,
			Type: meta[1],
			Mode: meta[0],
			Size: size,
		})
	}

	sort.Slice(entries, func(i, j int) bool {
		if entries[i].Type != entries[j].Type {
			return entries[i].Type == "tree"
		}
		return entries[i].Name < entries[j].Name
	})
	return entries, nil
}

func (f *Forge) ReadBlob(ctx context.Context, slug, ref, filePath string) (string, error) {
	repoPath, err := f.RepoPath(slug)
	if err != nil {
		return "", err
	}
	if ref == "" {
		ref = "HEAD"
	}
	cleanPath, err := sanitizeRepoFilePath(filePath)
	if err != nil {
		return "", err
	}
	out, err := runGit(ctx, repoPath, nil, nil, "show", ref+":"+cleanPath)
	if err != nil {
		return "", ErrRepoMissing
	}
	if len(out) > 512*1024 {
		out = out[:512*1024] + "\n\n... [truncated at 512 KB in web viewer]"
	}
	return out, nil
}

func (f *Forge) ListCommits(ctx context.Context, slug, ref string, limit int) ([]CommitInfo, error) {
	repoPath, err := f.RepoPath(slug)
	if err != nil {
		return nil, err
	}
	if ref == "" {
		ref = "HEAD"
	}
	if limit <= 0 || limit > 100 {
		limit = 35
	}
	out, err := runGit(ctx, repoPath, nil, nil, "log", fmt.Sprintf("-n%d", limit), "--format=%H%x1f%h%x1f%an%x1f%ae%x1f%at%x1f%s", ref)
	if err != nil {
		return []CommitInfo{}, nil
	}

	var commits []CommitInfo
	for _, line := range strings.Split(strings.TrimSpace(out), "\n") {
		if line == "" {
			continue
		}
		parts := strings.Split(line, "\x1f")
		if len(parts) < 6 {
			continue
		}
		ts, _ := strconv.ParseInt(parts[4], 10, 64)
		commits = append(commits, CommitInfo{
			SHA:         parts[0],
			ShortSHA:    parts[1],
			AuthorName:  parts[2],
			AuthorEmail: parts[3],
			Timestamp:   ts,
			Subject:     parts[5],
		})
	}
	return commits, nil
}

func (f *Forge) GetCommitDetail(ctx context.Context, slug, sha string) (*CommitInfo, error) {
	repoPath, err := f.RepoPath(slug)
	if err != nil {
		return nil, err
	}
	sha = sanitizeRefName(sha)
	out, err := runGit(ctx, repoPath, nil, nil, "show", "--format=%H%x1f%h%x1f%an%x1f%ae%x1f%at%x1f%s%x1f%b%x1e", "--patch", sha)
	if err != nil {
		return nil, err
	}
	idx := strings.IndexByte(out, '\x1e')
	if idx < 0 {
		return nil, errors.New("unexpected git show output")
	}
	header := out[:idx]
	patch := strings.TrimPrefix(out[idx+1:], "\n")
	if len(patch) > 512*1024 {
		patch = patch[:512*1024] + "\n... [diff truncated at 512 KB]"
	}

	parts := strings.Split(header, "\x1f")
	if len(parts) < 7 {
		return nil, errors.New("malformed commit header")
	}
	ts, _ := strconv.ParseInt(parts[4], 10, 64)
	return &CommitInfo{
		SHA:         parts[0],
		ShortSHA:    parts[1],
		AuthorName:  parts[2],
		AuthorEmail: parts[3],
		Timestamp:   ts,
		Subject:     parts[5],
		Body:        strings.TrimSpace(parts[6]),
		Patch:       patch,
	}, nil
}

// DiffBranches computes commits ahead, diffstat, and unified patch from target...source in a bare repository.
func (f *Forge) DiffBranches(ctx context.Context, slug, targetBranch, sourceBranch string) (*BranchDiffResult, error) {
	repoPath, err := f.RepoPath(slug)
	if err != nil {
		return nil, err
	}
	if _, err := os.Stat(repoPath); err != nil {
		return nil, ErrRepoMissing
	}

	target := sanitizeRefName(targetBranch)
	source := sanitizeRefName(sourceBranch)
	if target == "" || source == "" {
		return nil, errors.New("both target and source branches are required")
	}

	if _, err := runGit(ctx, repoPath, nil, nil, "rev-parse", "--verify", "refs/heads/"+target); err != nil {
		return nil, fmt.Errorf("target branch %q not found: %w", target, err)
	}
	if _, err := runGit(ctx, repoPath, nil, nil, "rev-parse", "--verify", "refs/heads/"+source); err != nil {
		return nil, fmt.Errorf("source branch %q not found: %w", source, err)
	}

	rangeTriple := "refs/heads/" + target + "...refs/heads/" + source
	rangeDouble := "refs/heads/" + target + "..refs/heads/" + source

	statOut, _ := runGit(ctx, repoPath, nil, nil, "diff", "--stat", rangeTriple)
	patchOut, _ := runGit(ctx, repoPath, nil, nil, "diff", rangeTriple)
	if len(patchOut) > 512*1024 {
		patchOut = patchOut[:512*1024] + "\n... [diff truncated at 512 KB]"
	}

	logOut, err := runGit(ctx, repoPath, nil, nil, "log", "-n50", "--format=%H%x1f%h%x1f%an%x1f%ae%x1f%at%x1f%s", rangeDouble)
	commits := []CommitInfo{}
	if err == nil {
		for _, line := range strings.Split(strings.TrimSpace(logOut), "\n") {
			if line == "" {
				continue
			}
			parts := strings.Split(line, "\x1f")
			if len(parts) < 6 {
				continue
			}
			ts, _ := strconv.ParseInt(parts[4], 10, 64)
			commits = append(commits, CommitInfo{
				SHA:         parts[0],
				ShortSHA:    parts[1],
				AuthorName:  parts[2],
				AuthorEmail: parts[3],
				Timestamp:   ts,
				Subject:     parts[5],
			})
		}
	}

	return &BranchDiffResult{
		SourceBranch: source,
		TargetBranch: target,
		AheadCount:   len(commits),
		Stat:         strings.TrimSpace(statOut),
		Patch:        strings.TrimSpace(patchOut),
		Commits:      commits,
	}, nil
}

// MergeBranches performs a pure bare-repo 3-way merge using git merge-tree --write-tree and creates a 2-parent merge commit.
func (f *Forge) MergeBranches(ctx context.Context, slug, sourceBranch, targetBranch, message, authorName, authorEmail string) (*CommitInfo, error) {
	repoPath, err := f.RepoPath(slug)
	if err != nil {
		return nil, err
	}
	if _, err := os.Stat(repoPath); err != nil {
		return nil, ErrRepoMissing
	}

	source := sanitizeRefName(sourceBranch)
	target := sanitizeRefName(targetBranch)
	if source == "" || target == "" || source == target {
		return nil, errors.New("distinct source and target branches are required")
	}
	msg := strings.TrimSpace(message)
	if msg == "" {
		msg = fmt.Sprintf("Merge branch %s into %s", source, target)
	}
	if strings.TrimSpace(authorName) == "" {
		authorName = "devbunker"
	}
	if strings.TrimSpace(authorEmail) == "" {
		authorEmail = authorName + "@devbunker.local"
	}

	mu := f.repoLock(slug)
	mu.Lock()
	defer mu.Unlock()

	targetOut, err := runGit(ctx, repoPath, nil, nil, "rev-parse", "--verify", "refs/heads/"+target)
	if err != nil {
		return nil, fmt.Errorf("target branch %q not found: %w", target, err)
	}
	sourceOut, err := runGit(ctx, repoPath, nil, nil, "rev-parse", "--verify", "refs/heads/"+source)
	if err != nil {
		return nil, fmt.Errorf("source branch %q not found: %w", source, err)
	}
	targetSHA := strings.TrimSpace(targetOut)
	sourceSHA := strings.TrimSpace(sourceOut)

	if targetSHA == sourceSHA {
		return nil, ErrNothingToMerge
	}
	if _, err := runGit(ctx, repoPath, nil, nil, "merge-base", "--is-ancestor", sourceSHA, targetSHA); err == nil {
		return nil, ErrNothingToMerge
	}

	mtCmd := exec.CommandContext(ctx, "git", "--git-dir="+repoPath, "merge-tree", "--write-tree", targetSHA, sourceSHA)
	var mtStdout, mtStderr bytes.Buffer
	mtCmd.Stdout = &mtStdout
	mtCmd.Stderr = &mtStderr
	if err := mtCmd.Run(); err != nil {
		detailText := strings.TrimSpace(mtStdout.String())
		if detailText == "" {
			detailText = strings.TrimSpace(mtStderr.String())
		}
		if strings.Contains(detailText, "CONFLICT") {
			return nil, fmt.Errorf("%w: %s", ErrMergeConflict, detailText)
		}
		return nil, fmt.Errorf("%w: %v (%s)", ErrMergeConflict, err, detailText)
	}

	lines := strings.Split(strings.TrimSpace(mtStdout.String()), "\n")
	if len(lines) == 0 || strings.TrimSpace(lines[0]) == "" {
		return nil, errors.New("git merge-tree returned empty tree hash")
	}
	treeSHA := strings.TrimSpace(lines[0])

	env := []string{
		"GIT_AUTHOR_NAME=" + authorName,
		"GIT_AUTHOR_EMAIL=" + authorEmail,
		"GIT_COMMITTER_NAME=" + authorName,
		"GIT_COMMITTER_EMAIL=" + authorEmail,
	}

	commitOut, err := runGit(ctx, repoPath, env, nil, "commit-tree", treeSHA, "-p", targetSHA, "-p", sourceSHA, "-m", msg)
	if err != nil {
		return nil, fmt.Errorf("git commit-tree: %w", err)
	}
	mergeSHA := strings.TrimSpace(commitOut)

	if _, err := runGit(ctx, repoPath, nil, nil, "update-ref", "refs/heads/"+target, mergeSHA, targetSHA); err != nil {
		return nil, fmt.Errorf("git update-ref: %w", err)
	}

	detail, err := f.GetCommitDetail(ctx, slug, mergeSHA)
	if err != nil {
		detail = &CommitInfo{
			SHA:         mergeSHA,
			ShortSHA:    shortHash(mergeSHA),
			Branch:      target,
			AuthorName:  authorName,
			AuthorEmail: authorEmail,
			Timestamp:   time.Now().Unix(),
			Subject:     msg,
		}
	} else {
		detail.Branch = target
	}

	if f.OnPush != nil {
		f.OnPush(PushNotification{
			RepoSlug:   strings.ToLower(slug),
			Branch:     target,
			PushedBy:   authorName,
			Via:        "pr",
			HeadCommit: detail,
		})
	}
	return detail, nil
}

// ServeSmartHTTP implements standard Git Smart HTTP transport (git clone, fetch, pull, push).
func (f *Forge) ServeSmartHTTP(w http.ResponseWriter, r *http.Request, slug, subPath, pushedBy string) {
	repoPath, err := f.RepoPath(slug)
	if err != nil {
		http.Error(w, "invalid repository", http.StatusBadRequest)
		return
	}
	if _, err := os.Stat(repoPath); err != nil {
		http.Error(w, "repository not found", http.StatusNotFound)
		return
	}

	switch {
	case r.Method == http.MethodGet && subPath == "info/refs":
		service := r.URL.Query().Get("service")
		if service != "git-upload-pack" && service != "git-receive-pack" {
			http.Error(w, "unsupported git smart http service", http.StatusBadRequest)
			return
		}
		subCmd := strings.TrimPrefix(service, "git-")
		w.Header().Set("Content-Type", fmt.Sprintf("application/x-%s-advertisement", service))
		w.Header().Set("Cache-Control", "no-cache")

		pkt := fmt.Sprintf("# service=%s\n", service)
		_, _ = fmt.Fprintf(w, "%04x%s0000", len(pkt)+4, pkt)

		cmd := exec.CommandContext(r.Context(), "git", subCmd, "--stateless-rpc", "--advertise-refs", repoPath)
		cmd.Stdout = w
		var stderr bytes.Buffer
		cmd.Stderr = &stderr
		if err := cmd.Run(); err != nil {
			http.Error(w, stderr.String(), http.StatusInternalServerError)
		}

	case r.Method == http.MethodPost && (subPath == "git-upload-pack" || subPath == "git-receive-pack"):
		service := subPath
		subCmd := strings.TrimPrefix(service, "git-")

		var bodyReader io.Reader = r.Body
		if r.Header.Get("Content-Encoding") == "gzip" {
			gz, err := gzip.NewReader(r.Body)
			if err != nil {
				http.Error(w, "invalid gzip body", http.StatusBadRequest)
				return
			}
			defer gz.Close()
			bodyReader = gz
		}

		w.Header().Set("Content-Type", fmt.Sprintf("application/x-%s-result", service))
		w.Header().Set("Cache-Control", "no-cache")

		cmd := exec.CommandContext(r.Context(), "git", subCmd, "--stateless-rpc", repoPath)
		cmd.Stdin = bodyReader
		cmd.Stdout = w
		if err := cmd.Run(); err == nil && service == "git-receive-pack" {
			f.emitLatestPush(r.Context(), slug, pushedBy, "http")
		}

	default:
		http.NotFound(w, r)
	}
}

func (f *Forge) emitLatestPush(ctx context.Context, slug, pushedBy, via string) {
	if f.OnPush == nil {
		return
	}
	branches, _ := f.ListBranches(ctx, slug)
	branchName := "main"
	if len(branches) > 0 {
		branchName = branches[0].Name
	}
	var head *CommitInfo
	commits, _ := f.ListCommits(ctx, slug, branchName, 1)
	if len(commits) > 0 {
		head, _ = f.GetCommitDetail(ctx, slug, commits[0].SHA)
	}
	f.OnPush(PushNotification{
		RepoSlug:   strings.ToLower(slug),
		Branch:     branchName,
		PushedBy:   pushedBy,
		Via:        via,
		HeadCommit: head,
	})
}

func runGit(ctx context.Context, bareDir string, extraEnv []string, stdin io.Reader, args ...string) (string, error) {
	fullArgs := append([]string{"--git-dir=" + bareDir}, args...)
	cmd := exec.CommandContext(ctx, "git", fullArgs...)
	if len(extraEnv) > 0 {
		cmd.Env = append(os.Environ(), extraEnv...)
	}
	if stdin != nil {
		cmd.Stdin = stdin
	}
	var stdout, stderr bytes.Buffer
	cmd.Stdout = &stdout
	cmd.Stderr = &stderr
	if err := cmd.Run(); err != nil {
		return "", fmt.Errorf("%v: %s", err, strings.TrimSpace(stderr.String()))
	}
	return stdout.String(), nil
}

func sanitizeRepoFilePath(p string) (string, error) {
	p = strings.TrimSpace(strings.ReplaceAll(p, "\\", "/"))
	p = strings.TrimPrefix(p, "/")
	if p == "" || strings.Contains(p, "..") {
		return "", ErrInvalidPath
	}
	cleaned := path.Clean(p)
	if cleaned == "." || cleaned == "/" || strings.HasPrefix(cleaned, "../") {
		return "", ErrInvalidPath
	}
	return cleaned, nil
}

func sanitizeRefName(ref string) string {
	ref = strings.TrimSpace(ref)
	var b strings.Builder
	for _, r := range ref {
		if (r >= 'a' && r <= 'z') || (r >= 'A' && r <= 'Z') || (r >= '0' && r <= '9') || r == '-' || r == '_' || r == '/' || r == '.' {
			b.WriteRune(r)
		}
	}
	return strings.Trim(b.String(), "/")
}

func shortHash(sha string) string {
	if len(sha) > 7 {
		return sha[:7]
	}
	return sha
}
