export type LangCode = 'de' | 'en' | 'es' | 'ru';

export const LANG_STORAGE_KEY = 'devbunker.lang.v1';

// Strictly alphabetical order by code and native name: DE, EN, ES, RU
export const SUPPORTED_LANGUAGES: ReadonlyArray<{
  code: LangCode;
  short: string;
  label: string;
}> = [
  { code: 'de', short: 'DE', label: 'DE - Deutsch' },
  { code: 'en', short: 'EN', label: 'EN - English' },
  { code: 'es', short: 'ES', label: 'ES - Español' },
  { code: 'ru', short: 'RU', label: 'RU - Русский' },
];

export function normalizeLang(raw?: string | null): LangCode {
  const clean = (raw || '').trim().toLowerCase();
  if (clean.startsWith('de')) return 'de';
  if (clean.startsWith('es')) return 'es';
  if (clean.startsWith('ru')) return 'ru';
  return 'en';
}

export function detectInitialLang(): LangCode {
  try {
    const saved = localStorage.getItem(LANG_STORAGE_KEY);
    if (saved) return normalizeLang(saved);
  } catch {
    // Ignore storage errors
  }
  return normalizeLang(typeof navigator !== 'undefined' ? navigator.language : 'en');
}

export interface Translations {
  // Media & voice attachment
  play: string;
  pause: string;
  decryptFailed: string;
  decrypting: string;
  decryptAndStream: string;
  save: string;
  decryptErrPrefix: string;
  decryptingChunks: (count: number) => string;
  attachmentVerified: (shaPrefix: string) => string;
  mediaKindLabel: (kind: 'voice' | 'image' | 'video' | 'file') => string;

  // Desktop bar & modal
  nodeLocalBadge: string;
  nodeRemoteBadge: string;
  nodeSettingsTooltip: string;
  winMinimize: string;
  winMaximize: string;
  winRestore: string;
  winCloseToTray: string;
  desktopAuthBarTitle: string;
  desktopModalTitle: string;
  close: string;
  interfaceLanguage: string;
  connectionMode: string;
  localEmbeddedServer: string;
  remoteTeamBunker: string;
  remoteServerUrlLabel: string;
  connecting: string;
  connectBtn: string;
  switchFailed: string;
  connectionFailed: string;
  localServerStatusDir: string;
  openDataFolder: string;
  restartLocalServer: string;
  localServerRestarted: string;
  autoStartTitle: (platform: string) => string;
  autoStartDesc: (platform: string) => string;
  on: string;
  off: string;
  quitStopServer: string;

  // Auth gate
  airGap: string;
  onWord: string;
  offWord: string;
  initBunkerTitle: string;
  authTitle: string;
  initBunkerDesc: string;
  authDesc: string;
  tabSignIn: string;
  tabJoinInvite: string;
  handleLabel: string;
  displayNameLabel: string;
  passphraseLabel: string;
  min8Chars: string;
  inviteTokenLabel: string;
  derivingKeys: string;
  provisionOwnerBtn: string;
  unlockSessionBtn: string;
  verifyJoinBtn: string;
  deviceFingerprintLabel: string;
  webCryptoErr: string;
  authFailed: string;

  // Topbar, statusbar & notices
  tabMessenger: string;
  tabGitForge: (count: number) => string;
  tabAccessSsh: string;
  lockBtn: string;
  statusReady: string;
  statusEnvelopeSent: string;
  statusSendErr: string;
  statusSnippetCopied: string;
  statusHttpCopied: string;
  statusSshCopied: string;
  statusSshRegistered: string;
  statusInvalidSshKey: string;
  statusSshRevoked: string;
  statusPassphraseShort: string;
  statusVaultExported: string;
  statusMicUnavailable: string;
  statusMicDenied: string;
  statusMediaDispatched: (kind: 'voice' | 'image' | 'video' | 'file') => string;
  statusMediaFailed: string;
  statusStrippingExif: string;
  statusInitUpload: (filename: string) => string;
  statusUploadingChunk: (idx: number, total: number) => string;
  statusFileTooLarge: (maxSize: string) => string;
  statusCommitted: (shortSha: string, repoSlug: string, branch: string) => string;
  statusCommitShort: (shortSha: string) => string;
  statusCommitFailed: string;
  statusCommitFetchFailed: string;
  statusRepoInit: (slug: string) => string;
  statusRepoCreateErr: string;
  statusChannelErr: string;
  statusInviteCopied: (code: string) => string;
  statusInviteErr: string;
  statusBlobReadErr: string;
  statusGitPushed: (slug: string, branch: string, via: string) => string;
  awaitingEpochKey: string;
  keyEpochMismatch: string;
  channelE2eeUnavailable: string;
  sovereignNodeFooter: string;
  cipherLabel: string;
  deviceFpLabel: string;
  decryptedPreviewAlt: string;

  // Tab 01: Messenger
  channelsHead: (count: number) => string;
  newBtn: string;
  channelSlugPlaceholder: string;
  topicPlaceholder: string;
  typeRepoChannel: string;
  typeTeamChannel: string;
  createChannelBtn: string;
  gitReposHead: string;
  plusRepoBtn: string;
  noBareReposYet: string;
  emptyTag: string;
  rosterHead: (count: number) => string;
  plusInviteBtn: string;
  tokenPrefix: string;
  selectChannel: string;
  repoBtn: (slug: string) => string;
  epochBadge: (epoch: number) => string;
  channelReadyHint: string;
  rawBtn: string;
  hideRawBtn: string;
  copyBtn: string;
  pushToRepoBtn: string;
  targetRepoLabel: string;
  autoInitPlaceholder: string;
  branchAndModeLabel: string;
  modeFile: string;
  modePatch: string;
  repoFilePathLabel: string;
  unifiedGitApplyLabel: string;
  pathsFromDiff: string;
  commitMsgPlaceholder: string;
  committingBtn: string;
  commitAndSyncBtn: string;
  inspectDiffBtn: string;
  ciphertextLabel: string;
  signatureLabel: string;
  recPrefix: string;
  cancelBtn: string;
  sendVoiceBtn: string;
  pasteCodePlaceholder: string;
  codeBtnOpen: string;
  codeBtnClose: string;
  mediaBtn: string;
  mediaBtnTooltip: string;
  micBtn: string;
  stopBtn: string;
  micBtnTooltip: string;
  composerPlaceholder: (channelSlug: string) => string;
  encryptingBtn: string;
  sendBtn: string;
  nodeTelemetryHead: string;
  specVersion: string;
  specDbDriver: string;
  specMediaStore: string;
  specRepos: string;
  specCiphertexts: string;
  specHeapMem: string;
  specOutbound: string;
  airGapZeroKb: string;
  verifiedEndpointsHead: (count: number) => string;

  // Tab 02: Git Forge
  bareReposHead: string;
  repoSlugPlaceholder: string;
  descPlaceholder: string;
  initBareRepoBtn: string;
  initTag: string;
  noRepoSelected: string;
  defaultRepoDesc: string;
  openE2eeChannelBtn: string;
  plusCommitFileBtn: string;
  smartHttpLabel: string;
  builtInSshLabel: string;
  filesAndTreeBtn: string;
  commitsBtn: (count: number) => string;
  branchLabel: string;
  filePathInRepoLabel: (slug: string, branch: string) => string;
  fileContentsLabel: string;
  commitToBranchBtn: (branch: string) => string;
  backToTreeBtn: string;
  emptyBranchHintPrefix: string;
  emptyBranchHintMiddle: string;
  emptyBranchHintOr: string;
  emptyBranchHintSuffix: string;
  colType: string;
  colName: string;
  colMode: string;
  colSize: string;
  dirTag: string;
  fileTag: string;
  byAuthor: (author: string) => string;
  allCommitsBtn: string;
  emptyDiff: string;
  colSha: string;
  colSubject: string;
  colAuthor: string;
  colTime: string;

  // Tab 03: Access, SSH & E2EE Vault
  securityVaultHeading: string;
  sshKeysHead: (port: number) => string;
  keyLabel: string;
  keyLabelPlaceholder: string;
  publicKeyLabel: string;
  registerSshBtn: string;
  revokeBtn: string;
  inviteTokensHead: string;
  inviteTokensDesc: string;
  generateInviteBtn: string;
  vaultBackupHead: string;
  vaultBackupDesc: string;
  vaultPassPlaceholder: string;
  exportBtn: string;

  // v0.7.0 Features: Epoch Rotation, Vault Restore, Member Revocation, PRs, Replies, Ctrl+K Search
  rotateKeyBtn: string;
  rotatingKeyBtn: string;
  statusEpochRotated: (epoch: number, count: number) => string;
  statusEpochRotateErr: string;
  vaultImportHead: string;
  vaultImportDesc: string;
  chooseVaultFileBtn: string;
  vaultFileSelected: (name: string) => string;
  importVaultBtn: string;
  statusVaultImported: (count: number) => string;
  statusVaultImportErr: string;
  authRestoreVaultToggle: string;
  revokeMemberBtn: string;
  revokedTag: string;
  confirmRevokeMember: (username: string) => string;
  statusMemberRevoked: (username: string) => string;
  pullRequestsBtn: (count: number) => string;
  newPrBtn: string;
  createPrTitle: string;
  prTitlePlaceholder: string;
  prDescPlaceholder: string;
  sourceBranchLabel: string;
  targetBranchLabel: string;
  openPrBtn: string;
  mergePrBtn: string;
  mergingPrBtn: string;
  closePrBtn: string;
  allPrsBtn: string;
  noPrsYet: string;
  prStatusLabel: (status: 'open' | 'merged' | 'closed') => string;
  prCommitsCount: (count: number) => string;
  statusPrCreated: (num: number) => string;
  statusPrMerged: (num: number, sha: string) => string;
  statusPrClosed: (num: number) => string;
  inspectPrBtn: string;
  needTwoBranchesHint: string;
  replyBtn: string;
  replyingTo: (username: string, seq: number) => string;
  cmdPaletteBtn: string;
  cmdPalettePlaceholder: string;
  cmdZeroKnowledgeBadge: string;
  cmdGroupMessages: string;
  cmdGroupChannels: string;
  cmdGroupRepos: string;
  cmdGroupActions: string;
  cmdNoMatches: string;
  cmdActionRotateKey: string;
  cmdActionNewRepo: string;
  cmdActionNewChannel: string;
  cmdActionAccessVault: string;
  cmdActionDesktopNode: string;
  cmdShortcutHint: string;
}

const DE: Translations = {
  play: 'START',
  pause: 'PAUSE',
  decryptFailed: 'ENTSCHLUESSELUNG FEHLGESCHLAGEN',
  decrypting: 'ENTSCHLUESSELE...',
  decryptAndStream: 'ENTSCHLUESSELN & LADEN',
  save: 'SPEICHERN',
  decryptErrPrefix: '[FEHLER]',
  decryptingChunks: (n) => `ENTSCHLUESSELE ${n} AES-256-GCM BLOCKE...`,
  attachmentVerified: (sha) =>
    `Verschluesselter Anhang geprueft (SHA-256: ${sha}...). Klicken Sie auf SPEICHERN.`,
  mediaKindLabel: (k) =>
    k === 'voice' ? 'SPRACHE' : k === 'image' ? 'BILD' : k === 'video' ? 'VIDEO' : 'DATEI',

  nodeLocalBadge: '[KNOTEN: LOKAL]',
  nodeRemoteBadge: '[KNOTEN: REMOTE]',
  nodeSettingsTooltip: 'Knoten-, Autostart- und Hintergrundeinstellungen',
  winMinimize: 'Minimieren',
  winMaximize: 'Maximieren',
  winRestore: 'Wiederherstellen',
  winCloseToTray: 'In den Hintergrund minimieren',
  desktopAuthBarTitle: 'DEVBUNKER DESKTOP',
  desktopModalTitle: 'DESKTOP-KNOTEN & HINTERGRUNDEINSTELLUNGEN',
  close: 'SCHLIESSEN',
  interfaceLanguage: 'OBERFLAECHENSPRACHE',
  connectionMode: 'VERBINDUNGSMODUS',
  localEmbeddedServer: 'LOKALER SERVER',
  remoteTeamBunker: 'TEAM-SERVER (REMOTE)',
  remoteServerUrlLabel: 'URL des entfernten DevBunker-Servers',
  connecting: 'VERBINDE...',
  connectBtn: 'VERBINDEN ->',
  switchFailed: 'Wechsel fehlgeschlagen',
  connectionFailed: 'Verbindung fehlgeschlagen',
  localServerStatusDir: 'LOKALER SERVERSTATUS & DATENORDNER',
  openDataFolder: 'DATENORDNER OEFFNEN',
  restartLocalServer: 'LOKALEN SERVER NEUSTARTEN',
  localServerRestarted: 'LOKALER SERVER NEUGESTARTET',
  autoStartTitle: (platform) =>
    platform === 'darwin'
      ? 'Bei macOS-Anmeldung im Hintergrund starten'
      : platform === 'win32'
      ? 'Mit Windows im Hintergrund starten'
      : 'Beim Systemstart im Hintergrund starten',
  autoStartDesc: (platform) =>
    platform === 'darwin'
      ? 'Minimiert beim Schliessen in die macOS-Menueleiste und das Dock'
      : 'Minimiert beim Schliessen in den Infobereich (Tray)',
  on: 'AN',
  off: 'AUS',
  quitStopServer: 'Vollstaendig beenden (Server stoppen)',

  airGap: 'AIR-GAP',
  onWord: 'AN',
  offWord: 'AUS',
  initBunkerTitle: 'BUNKER INITIALISIEREN',
  authTitle: 'ANMELDEN',
  initBunkerDesc:
    'Erstellt das Owner-Konto, lokale E2EE-Geraeteschluessel und das Git-Basisrepository.',
  authDesc: 'Lokaler Ende-zu-Ende-verschluesselter Arbeitsbereich & Git-Server.',
  tabSignIn: '01 / Anmelden',
  tabJoinInvite: '02 / Einladung',
  handleLabel: 'Benutzername',
  displayNameLabel: 'Anzeigename',
  passphraseLabel: 'Passwort (Argon2id-64MB)',
  min8Chars: 'Mind. 8 Zeichen',
  inviteTokenLabel: 'Einladungstoken',
  derivingKeys: 'SCHLUESSEL WERDEN ERZEUGT...',
  provisionOwnerBtn: 'OWNER ERSTELLEN & STARTEN ->',
  unlockSessionBtn: 'SITZUNG ENTSPERREN ->',
  verifyJoinBtn: 'EINLADUNG PRUEFEN & BEITRETEN ->',
  deviceFingerprintLabel: 'LOKALER SCHLUESSELFINGERABDRUCK (SHA-256)',
  webCryptoErr: 'WebCrypto nicht verfuegbar. Ueber localhost oder HTTPS oeffnen.',
  authFailed: 'Anmeldung fehlgeschlagen',

  tabMessenger: '[01 // MESSENGER]',
  tabGitForge: (n) => `[02 // GIT FORGE (${n})]`,
  tabAccessSsh: '[03 // ZUGANG & SSH]',
  lockBtn: 'SPERREN',
  statusReady: 'BEREIT',
  statusEnvelopeSent: 'E2EE-NACHRICHT GESENDET',
  statusSendErr: 'SENDEFEHLER',
  statusSnippetCopied: 'CODE KOPIERT',
  statusHttpCopied: 'HTTP-CLONE KOPIERT',
  statusSshCopied: 'SSH-CLONE KOPIERT',
  statusSshRegistered: 'SSH-SCHLUESSEL REGISTRIERT',
  statusInvalidSshKey: 'UNGUELTIGER SSH-SCHLUESSEL',
  statusSshRevoked: 'SSH-SCHLUESSEL WIDERRUFEN',
  statusPassphraseShort: 'PASSWORT MUSS MIND. 8 ZEICHEN HABEN',
  statusVaultExported: 'E2EE-BACKUP EXPORTIERT',
  statusMicUnavailable: 'MIKROFON-API NICHT VERFUEGBAR',
  statusMicDenied: 'MIKROFONZUGRIFF VERWEIGERT',
  statusMediaDispatched: (k) =>
    `E2EE-${k === 'voice' ? 'SPRACHE' : k === 'image' ? 'BILD' : k === 'video' ? 'VIDEO' : 'DATEI'} GESENDET`,
  statusMediaFailed: 'MEDIEN-UPLOAD FEHLGESCHLAGEN',
  statusStrippingExif: 'ENTFERNE EXIF-METADATEN LOKAL...',
  statusInitUpload: (fn) => `STARTE UPLOAD (${fn})...`,
  statusUploadingChunk: (i, tot) => `VERSCHLUESSELE & SENDE BLOCK ${i}/${tot}...`,
  statusFileTooLarge: (maxStr) => `Datei ueberschreitet Limit (${maxStr})`,
  statusCommitted: (sha, slug, br) => `COMMIT ${sha} -> ${slug}:${br}`,
  statusCommitShort: (sha) => `COMMIT ${sha}`,
  statusCommitFailed: 'GIT-COMMIT FEHLGESCHLAGEN',
  statusCommitFetchFailed: 'COMMIT KONNTE NICHT GELADEN WERDEN',
  statusRepoInit: (slug) => `REPO INITIALISIERT // ${slug}.git`,
  statusRepoCreateErr: 'REPO-ERSTELLUNGSFEHLER',
  statusChannelErr: 'KANALFEHLER',
  statusInviteCopied: (c) => `EINLADUNG KOPIERT // ${c}`,
  statusInviteErr: 'EINLADUNGSFEHLER',
  statusBlobReadErr: 'DATEI-LESEFEHLER',
  statusGitPushed: (slug, br, via) => `GIT PUSH // ${slug}:${br} (${via})`,
  awaitingEpochKey: 'WARTE AUF KANAL-SCHLUESSEL',
  keyEpochMismatch: 'SCHLUESSEL / EPOCHE STIMMT NICHT',
  channelE2eeUnavailable: 'Kanal-E2EE-Schluessel nicht verfuegbar',
  sovereignNodeFooter: 'AUTONOMER SELF-HOSTED KNOTEN',
  cipherLabel: 'CHIFFRE',
  deviceFpLabel: 'GERAET_FP',
  decryptedPreviewAlt: 'Entschluesselte Vorschau',

  channelsHead: (n) => `Kanaele (${n})`,
  newBtn: '+ NEU',
  channelSlugPlaceholder: 'slug (z.B. backend-core)',
  topicPlaceholder: 'Thema',
  typeRepoChannel: 'TYP: REPO-KANAL',
  typeTeamChannel: 'TYP: TEAM-KANAL',
  createChannelBtn: 'KANAL ERSTELLEN',
  gitReposHead: 'Git-Repositories',
  plusRepoBtn: '+ REPO',
  noBareReposYet: 'Noch keine Repos. Klicken Sie auf + REPO oder Push to Repo im Chat.',
  emptyTag: 'LEER',
  rosterHead: (n) => `Team (${n})`,
  plusInviteBtn: '+ EINLADEN',
  tokenPrefix: 'TOKEN',
  selectChannel: '// KANAL WAEHLEN',
  repoBtn: (slug) => `REPO: ${slug}.git ->`,
  epochBadge: (e) => `EPOCHE #${e}`,
  channelReadyHint:
    '[KANAL BEREIT] Zero-Knowledge-E2EE aktiv. Code per [+ CODE] anhaengen und mit [IN REPO PUSHEN] direkt in Git committen.',
  rawBtn: 'RAW',
  hideRawBtn: 'RAW VERBERGEN',
  copyBtn: 'KOPIEREN',
  pushToRepoBtn: 'IN REPO PUSHEN ->',
  targetRepoLabel: 'ZIEL-REPOSITORY',
  autoInitPlaceholder: 'core-repo (auto-init)',
  branchAndModeLabel: 'BRANCH & MODUS',
  modeFile: 'DATEI',
  modePatch: 'PATCH',
  repoFilePathLabel: 'DATEIPFAD IM REPO',
  unifiedGitApplyLabel: 'UNIFIED GIT APPLY',
  pathsFromDiff: '(Pfade aus Diff gelesen)',
  commitMsgPlaceholder: 'Commit-Nachricht...',
  committingBtn: 'COMMITTE...',
  commitAndSyncBtn: 'COMMIT & SYNC ->',
  inspectDiffBtn: 'DIFF ANSEHEN ->',
  ciphertextLabel: 'CHIFFRETEXT (AES-256-GCM)',
  signatureLabel: 'SIGNATUR (ECDSA-P256)',
  recPrefix: 'AUFN',
  cancelBtn: 'ABBRECHEN',
  sendVoiceBtn: 'SPRACHE SENDEN ->',
  pasteCodePlaceholder: 'Quellcode oder Unified Diff einfuegen...',
  codeBtnOpen: '[+ CODE]',
  codeBtnClose: '[- CODE]',
  mediaBtn: '[+ MEDIEN]',
  mediaBtnTooltip: 'Verschluesseltes Foto, Video oder Datei (Screenshots auch per Strg+V / Cmd+V)',
  micBtn: '[MIKRO]',
  stopBtn: '[STOPP]',
  micBtnTooltip: 'Verschluesselte Sprachnachricht aufnehmen',
  composerPlaceholder: (slug) =>
    `Verschluesselte Nachricht, Code oder Screenshot (Strg+V) an //${slug} senden...`,
  encryptingBtn: 'VERSCHLUESSELE',
  sendBtn: 'SENDEN ->',
  nodeTelemetryHead: 'Knoten-Telemetrie',
  specVersion: 'VERSION',
  specDbDriver: 'DB_TREIBER',
  specMediaStore: 'MEDIENSPEICHER',
  specRepos: 'REPOSITORIES',
  specCiphertexts: 'CHIFFRETEXTE',
  specHeapMem: 'SPEICHER_RAM',
  specOutbound: 'AUSGEHEND',
  airGapZeroKb: '0.0 KB (AIR-GAP)',
  verifiedEndpointsHead: (n) => `Verifizierte Geraete (${n})`,

  bareReposHead: 'Bare-Repositories',
  repoSlugPlaceholder: 'repo-slug',
  descPlaceholder: 'Beschreibung',
  initBareRepoBtn: 'BARE-REPO INITIALISIEREN',
  initTag: 'INIT',
  noRepoSelected:
    'Kein Repository gewaehlt. Klicken Sie links auf [+ NEU], um ein lokales Bare-Git-Repository anzulegen.',
  defaultRepoDesc: 'Lokales autonomes Bare-Git-Repository',
  openE2eeChannelBtn: 'E2EE-KANAL OEFFNEN ->',
  plusCommitFileBtn: '+ DATEI COMMITTEN',
  smartHttpLabel: 'Git Smart HTTP Clone / Push',
  builtInSshLabel: 'Integrierter SSH Clone / Push',
  filesAndTreeBtn: 'DATEIEN & BAUM',
  commitsBtn: (n) => `COMMITS (${n})`,
  branchLabel: 'BRANCH:',
  filePathInRepoLabel: (slug, br) => `Dateipfad in ${slug}.git (${br})`,
  fileContentsLabel: 'Dateiinhalt',
  commitToBranchBtn: (br) => `IN ${br.toUpperCase()} COMMITTEN ->`,
  backToTreeBtn: 'ZURUECK ZUM BAUM',
  emptyBranchHintPrefix: 'Branch',
  emptyBranchHintMiddle: 'enthaelt noch keine Commits. Nutzen Sie',
  emptyBranchHintOr: ', klicken Sie oben auf',
  emptyBranchHintSuffix: 'oder waehlen Sie IN REPO PUSHEN im Messenger.',
  colType: 'Typ',
  colName: 'Name',
  colMode: 'Modus',
  colSize: 'Groesse',
  dirTag: '[ORDNER]',
  fileTag: '[DATEI]',
  byAuthor: (a) => `von ${a}`,
  allCommitsBtn: 'ALLE COMMITS',
  emptyDiff: '(leerer Diff)',
  colSha: 'SHA',
  colSubject: 'Betreff',
  colAuthor: 'Autor',
  colTime: 'Zeit',

  securityVaultHeading: '// SICHERHEIT, SSH-TRANSPORT & E2EE-TRESOR',
  sshKeysHead: (port) => `Git SSH Public Keys (Port ${port})`,
  keyLabel: 'Schluesselname',
  keyLabelPlaceholder: 'Workstation Ed25519',
  publicKeyLabel: 'OpenSSH Public Key (ssh-ed25519 / ssh-rsa)',
  registerSshBtn: 'SSH-SCHLUESSEL REGISTRIEREN',
  revokeBtn: 'WIDERRUFEN',
  inviteTokensHead: 'Team-Einladungstokens',
  inviteTokensDesc: 'Erzeugen Sie Einladungstokens, damit Kollegen diesem Knoten beitreten koennen.',
  generateInviteBtn: 'EINLADUNGSTOKEN ERZEUGEN',
  vaultBackupHead: 'Verschluesseltes E2EE-Schluesselbackup',
  vaultBackupDesc:
    'Exportieren Sie Ihre privaten Geraete- und Kanalschluessel verschluesselt per PBKDF2-SHA256 (210.000 Runden) + AES-256-GCM.',
  vaultPassPlaceholder: 'Tresor-Passwort (8+ Zeichen)',
  exportBtn: 'EXPORTIEREN',

  rotateKeyBtn: 'SCHLUESSEL ROTIEREN',
  rotatingKeyBtn: 'ROTIERE...',
  statusEpochRotated: (ep, n) => `EPOCHE #${ep} ROTIERT (${n} GERAETE AKTUALISIERT)`,
  statusEpochRotateErr: 'SCHLUESSELROTATION FEHLGESCHLAGEN',
  vaultImportHead: 'E2EE-Backup wiederherstellen',
  vaultImportDesc: 'Importieren Sie eine JSON-Sicherungsdatei, um Geraete- und Kanalschluessel wiederherzustellen.',
  chooseVaultFileBtn: 'BACKUP-DATEI WAEHLEN',
  vaultFileSelected: (name) => `DATEI: ${name}`,
  importVaultBtn: 'IMPORTIEREN',
  statusVaultImported: (n) => `E2EE-TRESOR WIEDERHERGESTELLT (${n} KANALSCHLUESSEL)`,
  statusVaultImportErr: 'TRESOR-IMPORT FEHLGESCHLAGEN',
  authRestoreVaultToggle: 'E2EE-SCHLUESSEL-BACKUP WIEDERHERSTELLEN',
  revokeMemberBtn: 'ENTFERNEN',
  revokedTag: 'ENTFERNT',
  confirmRevokeMember: (u) => `@${u} dauerhaft widerrufen und alle Kanalschluessel fuer Forward Secrecy rotieren?`,
  statusMemberRevoked: (u) => `MITGLIED @${u} WIDERRUFEN & SCHLUESSEL ROTIERT`,
  pullRequestsBtn: (n) => `PULL REQUESTS (${n})`,
  newPrBtn: '+ NEUER PR',
  createPrTitle: 'LOKALEN PULL REQUEST EROEFFNEN',
  prTitlePlaceholder: 'PR-Titel (z.B. E2EE-Epoch-Rotation hinzufuegen)',
  prDescPlaceholder: 'Optionale Aenderungsbeschreibung...',
  sourceBranchLabel: 'QUELL-BRANCH',
  targetBranchLabel: 'ZIEL-BRANCH',
  openPrBtn: 'PULL REQUEST EROEFFNEN ->',
  mergePrBtn: 'PR MERGEN ->',
  mergingPrBtn: 'MERGE...',
  closePrBtn: 'PR SCHLIESSEN',
  allPrsBtn: 'ALLE PRS',
  noPrsYet: 'Noch keine Pull Requests. Erstellen Sie einen Feature-Branch und klicken Sie auf + NEUER PR.',
  prStatusLabel: (s) => (s === 'merged' ? 'GEMERGT' : s === 'closed' ? 'GESCHLOSSEN' : 'OFFEN'),
  prCommitsCount: (n) => `${n} Commit(s) voraus`,
  statusPrCreated: (n) => `PR #${n} EROEFFNET`,
  statusPrMerged: (n, sha) => `PR #${n} GEMERGT -> ${sha}`,
  statusPrClosed: (n) => `PR #${n} GESCHLOSSEN`,
  inspectPrBtn: 'PR ANSEHEN ->',
  needTwoBranchesHint: 'Mindestens 2 Branches erforderlich. Committen Sie zuerst auf einen Feature-Branch.',
  replyBtn: 'ANTWORT',
  replyingTo: (u, seq) => `ANTWORT AN @${u} (SEQ:${seq})`,
  cmdPaletteBtn: '[STRG+K]',
  cmdPalettePlaceholder: 'Entschluesselte Nachrichten, Kanaele, Repos, Aktionen suchen...',
  cmdZeroKnowledgeBadge: 'ZERO-KNOWLEDGE LOKALE SUCHE',
  cmdGroupMessages: 'ENTSCHLUESSELTE NACHRICHTEN',
  cmdGroupChannels: 'KANAELE',
  cmdGroupRepos: 'GIT-REPOSITORIES',
  cmdGroupActions: 'BEFEHLE',
  cmdNoMatches: 'Keine Treffer im lokalen Speicher oder Arbeitsbereich.',
  cmdActionRotateKey: 'Aktuellen Kanalschluessel rotieren (Epoche +1)',
  cmdActionNewRepo: 'Neues lokales Bare-Repository anlegen',
  cmdActionNewChannel: 'Neuen E2EE-Kanal erstellen',
  cmdActionAccessVault: 'SSH-Schluessel & E2EE-Tresor oeffnen',
  cmdActionDesktopNode: 'Desktop-Knoteneinstellungen oeffnen',
  cmdShortcutHint: 'ENTER zum Ausfuehren | ESC zum Schliessen',
};

const EN: Translations = {
  play: 'PLAY',
  pause: 'PAUSE',
  decryptFailed: 'DECRYPT FAILED',
  decrypting: 'DECRYPTING...',
  decryptAndStream: 'DECRYPT & STREAM',
  save: 'SAVE',
  decryptErrPrefix: '[DECRYPT ERR]',
  decryptingChunks: (n) => `DECRYPTING ${n} AES-256-GCM CHUNK(S)...`,
  attachmentVerified: (sha) =>
    `Encrypted attachment verified (SHA-256: ${sha}...). Click SAVE to download.`,
  mediaKindLabel: (k) => k.toUpperCase(),

  nodeLocalBadge: '[NODE: LOCAL]',
  nodeRemoteBadge: '[NODE: REMOTE]',
  nodeSettingsTooltip: 'Node, language, auto-start, and background tray settings',
  winMinimize: 'Minimize',
  winMaximize: 'Maximize',
  winRestore: 'Restore',
  winCloseToTray: 'Minimize to background tray',
  desktopAuthBarTitle: 'DEVBUNKER DESKTOP',
  desktopModalTitle: 'DESKTOP NODE & BACKGROUND SETTINGS',
  close: 'CLOSE',
  interfaceLanguage: 'INTERFACE LANGUAGE',
  connectionMode: 'CONNECTION MODE',
  localEmbeddedServer: 'LOCAL EMBEDDED SERVER',
  remoteTeamBunker: 'REMOTE TEAM BUNKER',
  remoteServerUrlLabel: 'Remote DevBunker Server URL',
  connecting: 'CONNECTING...',
  connectBtn: 'CONNECT ->',
  switchFailed: 'Switch failed',
  connectionFailed: 'Connection failed',
  localServerStatusDir: 'LOCAL SERVER STATUS & DATA DIRECTORY',
  openDataFolder: 'OPEN DATA FOLDER',
  restartLocalServer: 'RESTART LOCAL SERVER',
  localServerRestarted: 'LOCAL SERVER RESTARTED',
  autoStartTitle: (platform) =>
    platform === 'darwin'
      ? 'Launch at macOS login (background)'
      : platform === 'win32'
      ? 'Start with Windows (background)'
      : 'Start on system login (background)',
  autoStartDesc: (platform) =>
    platform === 'darwin'
      ? 'Minimizes to the macOS Menu Bar & Dock when closing the window'
      : 'Minimizes to the system tray notification area when closing the window',
  on: 'ON',
  off: 'OFF',
  quitStopServer: 'Quit Completely (Stop Server)',

  airGap: 'AIR-GAP',
  onWord: 'ON',
  offWord: 'OFF',
  initBunkerTitle: 'INITIALIZE BUNKER',
  authTitle: 'AUTHENTICATE',
  initBunkerDesc:
    'Provision the primary owner account, local E2EE device identity, and core Git bare repository.',
  authDesc: 'Local End-to-End Encrypted engineering workspace & Git forge.',
  tabSignIn: '01 / Sign In',
  tabJoinInvite: '02 / Join Invite',
  handleLabel: 'Handle / Username',
  displayNameLabel: 'Display Name',
  passphraseLabel: 'Passphrase (Argon2id-64MB)',
  min8Chars: 'Min 8 chars',
  inviteTokenLabel: 'Access Token / Invite',
  derivingKeys: 'DERIVING KEYS...',
  provisionOwnerBtn: 'PROVISION OWNER & START ->',
  unlockSessionBtn: 'UNLOCK SESSION ->',
  verifyJoinBtn: 'VERIFY INVITE & JOIN ->',
  deviceFingerprintLabel: 'LOCAL DEVICE KEY FINGERPRINT (SHA-256)',
  webCryptoErr: 'WebCrypto unavailable. Access via localhost or HTTPS.',
  authFailed: 'Authentication failed',

  tabMessenger: '[01 // MESSENGER]',
  tabGitForge: (n) => `[02 // GIT FORGE (${n})]`,
  tabAccessSsh: '[03 // ACCESS & SSH]',
  lockBtn: 'LOCK',
  statusReady: 'READY',
  statusEnvelopeSent: 'E2EE ENVELOPE DISPATCHED',
  statusSendErr: 'SEND ERROR',
  statusSnippetCopied: 'SNIPPET COPIED',
  statusHttpCopied: 'HTTP CLONE COPIED',
  statusSshCopied: 'SSH CLONE COPIED',
  statusSshRegistered: 'SSH PUBLIC KEY REGISTERED',
  statusInvalidSshKey: 'INVALID SSH KEY',
  statusSshRevoked: 'SSH KEY REVOKED',
  statusPassphraseShort: 'PASSPHRASE MUST BE 8+ CHARS',
  statusVaultExported: 'E2EE KEY VAULT EXPORTED',
  statusMicUnavailable: 'MICROPHONE API UNAVAILABLE',
  statusMicDenied: 'MIC PERMISSION DENIED',
  statusMediaDispatched: (k) => `E2EE ${k.toUpperCase()} DISPATCHED`,
  statusMediaFailed: 'MEDIA UPLOAD FAILED',
  statusStrippingExif: 'STRIPPING EXIF METADATA LOCALLY...',
  statusInitUpload: (fn) => `INITIALIZING BLOB UPLOAD (${fn})...`,
  statusUploadingChunk: (i, tot) => `ENCRYPTING & UPLOADING CHUNK ${i}/${tot}...`,
  statusFileTooLarge: (maxStr) => `File exceeds limit (${maxStr})`,
  statusCommitted: (sha, slug, br) => `COMMITTED ${sha} -> ${slug}:${br}`,
  statusCommitShort: (sha) => `COMMITTED ${sha}`,
  statusCommitFailed: 'GIT COMMIT FAILED',
  statusCommitFetchFailed: 'COMMIT FETCH FAILED',
  statusRepoInit: (slug) => `REPO INITIALIZED // ${slug}.git`,
  statusRepoCreateErr: 'REPO CREATE ERROR',
  statusChannelErr: 'CHANNEL ERROR',
  statusInviteCopied: (c) => `INVITE COPIED // ${c}`,
  statusInviteErr: 'INVITE ERROR',
  statusBlobReadErr: 'BLOB READ ERROR',
  statusGitPushed: (slug, br, via) => `GIT PUSH // ${slug}:${br} (${via})`,
  awaitingEpochKey: 'AWAITING EPOCH KEY',
  keyEpochMismatch: 'KEY/EPOCH MISMATCH',
  channelE2eeUnavailable: 'Channel E2EE key unavailable',
  sovereignNodeFooter: 'SOVEREIGN SELF-HOSTED NODE',
  cipherLabel: 'CIPHER',
  deviceFpLabel: 'DEVICE_FP',
  decryptedPreviewAlt: 'Decrypted preview',

  channelsHead: (n) => `Channels (${n})`,
  newBtn: '+ NEW',
  channelSlugPlaceholder: 'slug (e.g. backend-core)',
  topicPlaceholder: 'Topic',
  typeRepoChannel: 'TYPE: REPO CHANNEL',
  typeTeamChannel: 'TYPE: TEAM CHANNEL',
  createChannelBtn: 'CREATE CHANNEL',
  gitReposHead: 'Git Repositories',
  plusRepoBtn: '+ REPO',
  noBareReposYet: 'No bare repos yet. Click + REPO or Push to Repo on any code block.',
  emptyTag: 'EMPTY',
  rosterHead: (n) => `Roster (${n})`,
  plusInviteBtn: '+ INVITE',
  tokenPrefix: 'TOKEN',
  selectChannel: '// SELECT CHANNEL',
  repoBtn: (slug) => `REPO: ${slug}.git ->`,
  epochBadge: (e) => `EPOCH #${e}`,
  channelReadyHint:
    '[CHANNEL READY] Zero-knowledge E2EE active. Attach code or diffs with [+ CODE] and commit straight to Git via [PUSH TO REPO].',
  rawBtn: 'RAW',
  hideRawBtn: 'HIDE RAW',
  copyBtn: 'COPY',
  pushToRepoBtn: 'PUSH TO REPO ->',
  targetRepoLabel: 'TARGET REPOSITORY',
  autoInitPlaceholder: 'core-repo (auto-init)',
  branchAndModeLabel: 'BRANCH & MODE',
  modeFile: 'FILE',
  modePatch: 'PATCH',
  repoFilePathLabel: 'REPO FILE PATH',
  unifiedGitApplyLabel: 'UNIFIED GIT APPLY',
  pathsFromDiff: '(paths read from diff)',
  commitMsgPlaceholder: 'Commit message...',
  committingBtn: 'COMMITTING...',
  commitAndSyncBtn: 'COMMIT & SYNC ->',
  inspectDiffBtn: 'INSPECT DIFF ->',
  ciphertextLabel: 'CIPHERTEXT (AES-256-GCM)',
  signatureLabel: 'SIGNATURE (ECDSA-P256)',
  recPrefix: 'REC',
  cancelBtn: 'CANCEL',
  sendVoiceBtn: 'SEND VOICE ->',
  pasteCodePlaceholder: 'Paste source file or unified diff...',
  codeBtnOpen: '[+ CODE]',
  codeBtnClose: '[- CODE]',
  mediaBtn: '[+ MEDIA]',
  mediaBtnTooltip: 'Attach encrypted photo, video, or file (you can also paste screenshots with Ctrl+V)',
  micBtn: '[MIC]',
  stopBtn: '[STOP]',
  micBtnTooltip: 'Record encrypted voice message',
  composerPlaceholder: (slug) =>
    `Transmit encrypted message, code, or paste screenshot (Ctrl+V) to //${slug}...`,
  encryptingBtn: 'ENCRYPTING',
  sendBtn: 'SEND ->',
  nodeTelemetryHead: 'Node Telemetry',
  specVersion: 'VERSION',
  specDbDriver: 'DB_DRIVER',
  specMediaStore: 'MEDIA_STORE',
  specRepos: 'REPOSITORIES',
  specCiphertexts: 'CIPHERTEXTS',
  specHeapMem: 'HEAP_MEM',
  specOutbound: 'OUTBOUND',
  airGapZeroKb: '0.0 KB (AIR-GAP)',
  verifiedEndpointsHead: (n) => `Verified Endpoints (${n})`,

  bareReposHead: 'Bare Repositories',
  repoSlugPlaceholder: 'repo-slug',
  descPlaceholder: 'Description',
  initBareRepoBtn: 'INIT BARE REPO',
  initTag: 'INIT',
  noRepoSelected:
    'No repository selected. Click [+ NEW] on the left rail to initialize a local bare Git repository.',
  defaultRepoDesc: 'Local sovereign bare Git repository',
  openE2eeChannelBtn: 'OPEN E2EE CHANNEL ->',
  plusCommitFileBtn: '+ COMMIT FILE',
  smartHttpLabel: 'Git Smart HTTP Clone / Push',
  builtInSshLabel: 'Built-In SSH Clone / Push',
  filesAndTreeBtn: 'FILES & TREE',
  commitsBtn: (n) => `COMMITS (${n})`,
  branchLabel: 'BRANCH:',
  filePathInRepoLabel: (slug, br) => `File Path in ${slug}.git (${br})`,
  fileContentsLabel: 'File Contents',
  commitToBranchBtn: (br) => `COMMIT TO ${br.toUpperCase()} ->`,
  backToTreeBtn: 'BACK TO TREE',
  emptyBranchHintPrefix: 'Repository branch',
  emptyBranchHintMiddle: 'has no commits yet. Push via',
  emptyBranchHintOr: ', click',
  emptyBranchHintSuffix: 'above, or use PUSH TO REPO on any code snippet in Messenger.',
  colType: 'Type',
  colName: 'Name',
  colMode: 'Mode',
  colSize: 'Size',
  dirTag: '[DIR]',
  fileTag: '[FILE]',
  byAuthor: (a) => `by ${a}`,
  allCommitsBtn: 'ALL COMMITS',
  emptyDiff: '(empty diff)',
  colSha: 'SHA',
  colSubject: 'Subject',
  colAuthor: 'Author',
  colTime: 'Time',

  securityVaultHeading: '// SECURITY, SSH TRANSPORT & E2EE VAULT',
  sshKeysHead: (port) => `Git SSH Public Keys (Port ${port})`,
  keyLabel: 'Key Label',
  keyLabelPlaceholder: 'Workstation Ed25519',
  publicKeyLabel: 'OpenSSH Public Key (ssh-ed25519 / ssh-rsa)',
  registerSshBtn: 'REGISTER SSH KEY',
  revokeBtn: 'REVOKE',
  inviteTokensHead: 'Team Invite Tokens',
  inviteTokensDesc: 'Generate single/multi-use invite tokens for teammates to join this node.',
  generateInviteBtn: 'GENERATE INVITE TOKEN',
  vaultBackupHead: 'Encrypted E2EE Key Vault Backup',
  vaultBackupDesc:
    'Export your local device private keys and channel epoch keys encrypted via PBKDF2-SHA256 (210,000 rounds) + AES-256-GCM.',
  vaultPassPlaceholder: 'Vault passphrase (8+ chars)',
  exportBtn: 'EXPORT',

  rotateKeyBtn: 'ROTATE KEY',
  rotatingKeyBtn: 'ROTATING...',
  statusEpochRotated: (ep, n) => `EPOCH #${ep} ROTATED (${n} DEVICES RE-KEYED)`,
  statusEpochRotateErr: 'EPOCH ROTATION FAILED',
  vaultImportHead: 'Restore Encrypted Vault Backup',
  vaultImportDesc: 'Import a previously exported .json vault file to restore private device keys and channel keys.',
  chooseVaultFileBtn: 'CHOOSE VAULT FILE',
  vaultFileSelected: (name) => `FILE: ${name}`,
  importVaultBtn: 'IMPORT',
  statusVaultImported: (n) => `E2EE VAULT RESTORED (${n} CHANNEL KEYS)`,
  statusVaultImportErr: 'VAULT IMPORT FAILED',
  authRestoreVaultToggle: 'RESTORE E2EE KEY VAULT',
  revokeMemberBtn: 'REVOKE',
  revokedTag: 'REVOKED',
  confirmRevokeMember: (u) => `Permanently revoke @${u} and rotate all channel keys for forward secrecy?`,
  statusMemberRevoked: (u) => `MEMBER @${u} REVOKED & KEYS ROTATED`,
  pullRequestsBtn: (n) => `PULL REQUESTS (${n})`,
  newPrBtn: '+ NEW PR',
  createPrTitle: 'OPEN LOCAL PULL REQUEST',
  prTitlePlaceholder: 'PR title (e.g. Implement epoch key rotation)',
  prDescPlaceholder: 'Optional summary of changes...',
  sourceBranchLabel: 'SOURCE BRANCH',
  targetBranchLabel: 'TARGET BRANCH',
  openPrBtn: 'OPEN PULL REQUEST ->',
  mergePrBtn: 'MERGE PR ->',
  mergingPrBtn: 'MERGING...',
  closePrBtn: 'CLOSE PR',
  allPrsBtn: 'ALL PRS',
  noPrsYet: 'No pull requests yet. Push a feature branch and click + NEW PR to review diffs and merge cleanly.',
  prStatusLabel: (s) => (s === 'merged' ? 'MERGED' : s === 'closed' ? 'CLOSED' : 'OPEN'),
  prCommitsCount: (n) => `${n} commit(s) ahead`,
  statusPrCreated: (n) => `PR #${n} OPENED`,
  statusPrMerged: (n, sha) => `PR #${n} MERGED -> ${sha}`,
  statusPrClosed: (n) => `PR #${n} CLOSED`,
  inspectPrBtn: 'INSPECT PR ->',
  needTwoBranchesHint: 'At least 2 branches are required. Push or commit to a feature branch first.',
  replyBtn: 'REPLY',
  replyingTo: (u, seq) => `REPLYING TO @${u} (SEQ:${seq})`,
  cmdPaletteBtn: '[CTRL+K]',
  cmdPalettePlaceholder: 'Search decrypted messages, channels, repos, or commands...',
  cmdZeroKnowledgeBadge: 'ZERO-KNOWLEDGE LOCAL SEARCH',
  cmdGroupMessages: 'DECRYPTED MESSAGES (IN MEMORY)',
  cmdGroupChannels: 'CHANNELS',
  cmdGroupRepos: 'GIT REPOSITORIES',
  cmdGroupActions: 'QUICK ACTIONS',
  cmdNoMatches: 'No matching entries in local decrypted memory or workspace.',
  cmdActionRotateKey: 'Rotate active channel key (Epoch +1)',
  cmdActionNewRepo: 'Create new local bare Git repository',
  cmdActionNewChannel: 'Create new E2EE channel',
  cmdActionAccessVault: 'Open SSH Keys & E2EE Vault',
  cmdActionDesktopNode: 'Open Desktop Node & Tray Settings',
  cmdShortcutHint: 'ENTER to jump | ESC to close',
};

const ES: Translations = {
  play: 'REPRODUCIR',
  pause: 'PAUSA',
  decryptFailed: 'ERROR AL DESCIFRAR',
  decrypting: 'DESCIFRANDO...',
  decryptAndStream: 'DESCIFRAR Y VER',
  save: 'GUARDAR',
  decryptErrPrefix: '[ERROR]',
  decryptingChunks: (n) => `DESCIFRANDO ${n} BLOQUE(S) AES-256-GCM...`,
  attachmentVerified: (sha) =>
    `Adjunto cifrado verificado (SHA-256: ${sha}...). Haz clic en GUARDAR para descargar.`,
  mediaKindLabel: (k) =>
    k === 'voice' ? 'VOZ' : k === 'image' ? 'IMAGEN' : k === 'video' ? 'VIDEO' : 'ARCHIVO',

  nodeLocalBadge: '[NODO: LOCAL]',
  nodeRemoteBadge: '[NODO: REMOTO]',
  nodeSettingsTooltip: 'Ajustes de nodo, idioma, inicio automatico y bandeja',
  winMinimize: 'Minimizar',
  winMaximize: 'Maximizar',
  winRestore: 'Restaurar',
  winCloseToTray: 'Minimizar en segundo plano',
  desktopAuthBarTitle: 'DEVBUNKER DESKTOP',
  desktopModalTitle: 'NODO DE ESCRITORIO Y SEGUNDO PLANO',
  close: 'CERRAR',
  interfaceLanguage: 'IDIOMA DE LA INTERFAZ',
  connectionMode: 'MODO DE CONEXION',
  localEmbeddedServer: 'SERVIDOR LOCAL INTEGRADO',
  remoteTeamBunker: 'BUNKER REMOTO DEL EQUIPO',
  remoteServerUrlLabel: 'URL del servidor DevBunker remoto',
  connecting: 'CONECTANDO...',
  connectBtn: 'CONECTAR ->',
  switchFailed: 'Error al cambiar de modo',
  connectionFailed: 'Error de conexion',
  localServerStatusDir: 'ESTADO DEL SERVIDOR LOCAL Y CARPETA DE DATOS',
  openDataFolder: 'ABRIR CARPETA DE DATOS',
  restartLocalServer: 'REINICIAR SERVIDOR LOCAL',
  localServerRestarted: 'SERVIDOR LOCAL REINICIADO',
  autoStartTitle: (platform) =>
    platform === 'darwin'
      ? 'Iniciar con macOS en segundo plano'
      : platform === 'win32'
      ? 'Iniciar con Windows en segundo plano'
      : 'Iniciar con el sistema en segundo plano',
  autoStartDesc: (platform) =>
    platform === 'darwin'
      ? 'Se minimiza a la barra de menus y al Dock al cerrar la ventana'
      : 'Se minimiza a la bandeja del sistema al cerrar la ventana',
  on: 'SI',
  off: 'NO',
  quitStopServer: 'Salir completamente (Detener servidor)',

  airGap: 'AIR-GAP',
  onWord: 'SI',
  offWord: 'NO',
  initBunkerTitle: 'INICIALIZAR BUNKER',
  authTitle: 'AUTENTICAR',
  initBunkerDesc:
    'Crea la cuenta principal Owner, las claves locales E2EE y el repositorio Git inicial.',
  authDesc: 'Espacio de ingenieria con cifrado de extremo a extremo y Git local.',
  tabSignIn: '01 / Entrar',
  tabJoinInvite: '02 / Invitacion',
  handleLabel: 'Usuario',
  displayNameLabel: 'Nombre visible',
  passphraseLabel: 'Contrasena (Argon2id-64MB)',
  min8Chars: 'Min. 8 caracteres',
  inviteTokenLabel: 'Token de acceso / Invitacion',
  derivingKeys: 'GENERANDO CLAVES...',
  provisionOwnerBtn: 'CREAR OWNER Y EMPEZAR ->',
  unlockSessionBtn: 'DESBLOQUEAR SESION ->',
  verifyJoinBtn: 'VERIFICAR Y UNIRSE ->',
  deviceFingerprintLabel: 'HUELLA DE CLAVE DEL DISPOSITIVO (SHA-256)',
  webCryptoErr: 'WebCrypto no disponible. Accede mediante localhost o HTTPS.',
  authFailed: 'Error de autenticacion',

  tabMessenger: '[01 // MENSAJERIA]',
  tabGitForge: (n) => `[02 // GIT FORGE (${n})]`,
  tabAccessSsh: '[03 // ACCESO Y SSH]',
  lockBtn: 'BLOQUEAR',
  statusReady: 'LISTO',
  statusEnvelopeSent: 'MENSAJE E2EE ENVIADO',
  statusSendErr: 'ERROR DE ENVIO',
  statusSnippetCopied: 'CODIGO COPIADO',
  statusHttpCopied: 'URL HTTP COPIADA',
  statusSshCopied: 'URL SSH COPIADA',
  statusSshRegistered: 'CLAVE SSH REGISTRADA',
  statusInvalidSshKey: 'CLAVE SSH NO VALIDA',
  statusSshRevoked: 'CLAVE SSH REVOCADA',
  statusPassphraseShort: 'LA CONTRASENA DEBE TENER 8+ CARACTERES',
  statusVaultExported: 'COPIA DE CLAVES E2EE EXPORTADA',
  statusMicUnavailable: 'API DE MICROFONO NO DISPONIBLE',
  statusMicDenied: 'PERMISO DE MICROFONO DENEGADO',
  statusMediaDispatched: (k) =>
    `${k === 'voice' ? 'AUDIO' : k === 'image' ? 'IMAGEN' : k === 'video' ? 'VIDEO' : 'ARCHIVO'} E2EE ENVIADO`,
  statusMediaFailed: 'ERROR AL SUBIR ARCHIVO',
  statusStrippingExif: 'LIMPIANDO METADATOS EXIF LOCALMENTE...',
  statusInitUpload: (fn) => `INICIANDO SUBIDA (${fn})...`,
  statusUploadingChunk: (i, tot) => `CIFRANDO Y SUBIENDO BLOQUE ${i}/${tot}...`,
  statusFileTooLarge: (maxStr) => `El archivo supera el limite (${maxStr})`,
  statusCommitted: (sha, slug, br) => `COMMIT ${sha} -> ${slug}:${br}`,
  statusCommitShort: (sha) => `COMMIT ${sha}`,
  statusCommitFailed: 'ERROR EN COMMIT GIT',
  statusCommitFetchFailed: 'ERROR AL OBTENER COMMIT',
  statusRepoInit: (slug) => `REPO INICIALIZADO // ${slug}.git`,
  statusRepoCreateErr: 'ERROR AL CREAR REPO',
  statusChannelErr: 'ERROR EN CANAL',
  statusInviteCopied: (c) => `INVITACION COPIADA // ${c}`,
  statusInviteErr: 'ERROR EN INVITACION',
  statusBlobReadErr: 'ERROR DE LECTURA DE ARCHIVO',
  statusGitPushed: (slug, br, via) => `GIT PUSH // ${slug}:${br} (${via})`,
  awaitingEpochKey: 'ESPERANDO CLAVE DEL CANAL',
  keyEpochMismatch: 'CLAVE / EPOCA NO COINCIDE',
  channelE2eeUnavailable: 'Clave E2EE del canal no disponible',
  sovereignNodeFooter: 'NODO AUTONOMO SELF-HOSTED',
  cipherLabel: 'CIFRADO',
  deviceFpLabel: 'DISPOSITIVO_FP',
  decryptedPreviewAlt: 'Vista previa descifrada',

  channelsHead: (n) => `Canales (${n})`,
  newBtn: '+ NUEVO',
  channelSlugPlaceholder: 'slug (ej. backend-core)',
  topicPlaceholder: 'Tema',
  typeRepoChannel: 'TIPO: CANAL DE REPO',
  typeTeamChannel: 'TIPO: CANAL DE EQUIPO',
  createChannelBtn: 'CREAR CANAL',
  gitReposHead: 'Repositorios Git',
  plusRepoBtn: '+ REPO',
  noBareReposYet: 'Aun no hay repos. Pulsa + REPO o Push to Repo en un bloque de codigo.',
  emptyTag: 'VACIO',
  rosterHead: (n) => `Equipo (${n})`,
  plusInviteBtn: '+ INVITAR',
  tokenPrefix: 'TOKEN',
  selectChannel: '// ELEGIR CANAL',
  repoBtn: (slug) => `REPO: ${slug}.git ->`,
  epochBadge: (e) => `EPOCA #${e}`,
  channelReadyHint:
    '[CANAL LISTO] Cifrado E2EE activo. Adjunta codigo con [+ CODIGO] y envialo directo a Git con [ENVIAR A REPO].',
  rawBtn: 'RAW',
  hideRawBtn: 'OCULTAR RAW',
  copyBtn: 'COPIAR',
  pushToRepoBtn: 'ENVIAR A REPO ->',
  targetRepoLabel: 'REPOSITORIO DESTINO',
  autoInitPlaceholder: 'core-repo (auto-init)',
  branchAndModeLabel: 'RAMA Y MODO',
  modeFile: 'ARCHIVO',
  modePatch: 'PARCHE',
  repoFilePathLabel: 'RUTA EN EL REPO',
  unifiedGitApplyLabel: 'APLICAR DIFF UNIFICADO',
  pathsFromDiff: '(rutas leidas del diff)',
  commitMsgPlaceholder: 'Mensaje del commit...',
  committingBtn: 'GUARDANDO...',
  commitAndSyncBtn: 'COMMIT Y SYNC ->',
  inspectDiffBtn: 'VER DIFF ->',
  ciphertextLabel: 'TEXTO CIFRADO (AES-256-GCM)',
  signatureLabel: 'FIRMA (ECDSA-P256)',
  recPrefix: 'GRAB',
  cancelBtn: 'CANCELAR',
  sendVoiceBtn: 'ENVIAR VOZ ->',
  pasteCodePlaceholder: 'Pega codigo fuente o unified diff...',
  codeBtnOpen: '[+ CODIGO]',
  codeBtnClose: '[- CODIGO]',
  mediaBtn: '[+ MEDIA]',
  mediaBtnTooltip: 'Adjuntar foto, video o archivo cifrado (tambien puedes pegar capturas con Ctrl+V)',
  micBtn: '[MIC]',
  stopBtn: '[PARAR]',
  micBtnTooltip: 'Grabar nota de voz cifrada',
  composerPlaceholder: (slug) =>
    `Envia mensaje cifrado, codigo o captura (Ctrl+V) a //${slug}...`,
  encryptingBtn: 'CIFRANDO',
  sendBtn: 'ENVIAR ->',
  nodeTelemetryHead: 'Telemetria del Nodo',
  specVersion: 'VERSION',
  specDbDriver: 'MOTOR_BD',
  specMediaStore: 'ALMACEN_MEDIA',
  specRepos: 'REPOSITORIOS',
  specCiphertexts: 'CIFRADOS',
  specHeapMem: 'MEMORIA_RAM',
  specOutbound: 'SALIENTE',
  airGapZeroKb: '0.0 KB (AIR-GAP)',
  verifiedEndpointsHead: (n) => `Dispositivos Verificados (${n})`,

  bareReposHead: 'Repositorios Bare',
  repoSlugPlaceholder: 'nombre-repo',
  descPlaceholder: 'Descripcion',
  initBareRepoBtn: 'INICIALIZAR REPO',
  initTag: 'INIT',
  noRepoSelected:
    'Ningun repositorio seleccionado. Pulsa [+ NUEVO] a la izquierda para crear un repositorio Git local.',
  defaultRepoDesc: 'Repositorio Git bare soberano local',
  openE2eeChannelBtn: 'ABRIR CANAL E2EE ->',
  plusCommitFileBtn: '+ SUBIR ARCHIVO',
  smartHttpLabel: 'Git Smart HTTP Clone / Push',
  builtInSshLabel: 'SSH Integrado Clone / Push',
  filesAndTreeBtn: 'ARCHIVOS Y ARBOL',
  commitsBtn: (n) => `COMMITS (${n})`,
  branchLabel: 'RAMA:',
  filePathInRepoLabel: (slug, br) => `Ruta del archivo en ${slug}.git (${br})`,
  fileContentsLabel: 'Contenido del archivo',
  commitToBranchBtn: (br) => `COMMIT A ${br.toUpperCase()} ->`,
  backToTreeBtn: 'VOLVER AL ARBOL',
  emptyBranchHintPrefix: 'La rama',
  emptyBranchHintMiddle: 'aun no tiene commits. Haz',
  emptyBranchHintOr: ', pulsa',
  emptyBranchHintSuffix: 'arriba o usa ENVIAR A REPO en el chat.',
  colType: 'Tipo',
  colName: 'Nombre',
  colMode: 'Modo',
  colSize: 'Tamano',
  dirTag: '[DIR]',
  fileTag: '[ARCHIVO]',
  byAuthor: (a) => `por ${a}`,
  allCommitsBtn: 'TODOS LOS COMMITS',
  emptyDiff: '(diff vacio)',
  colSha: 'SHA',
  colSubject: 'Asunto',
  colAuthor: 'Autor',
  colTime: 'Fecha',

  securityVaultHeading: '// SEGURIDAD, TRANSPORTE SSH Y BOVEDA E2EE',
  sshKeysHead: (port) => `Claves Publicas Git SSH (Puerto ${port})`,
  keyLabel: 'Etiqueta de clave',
  keyLabelPlaceholder: 'Estacion Ed25519',
  publicKeyLabel: 'Clave Publica OpenSSH (ssh-ed25519 / ssh-rsa)',
  registerSshBtn: 'REGISTRAR CLAVE SSH',
  revokeBtn: 'REVOCAR',
  inviteTokensHead: 'Tokens de Invitacion',
  inviteTokensDesc: 'Genera tokens de un solo uso o multiples usos para invitar a tu equipo.',
  generateInviteBtn: 'GENERAR TOKEN DE INVITACION',
  vaultBackupHead: 'Respaldo Cifrado de Boveda E2EE',
  vaultBackupDesc:
    'Exporta tus claves privadas del dispositivo y de canales cifradas con PBKDF2-SHA256 (210.000 rondas) + AES-256-GCM.',
  vaultPassPlaceholder: 'Contrasena de respaldo (8+ caracteres)',
  exportBtn: 'EXPORTAR',

  rotateKeyBtn: 'ROTAR CLAVE',
  rotatingKeyBtn: 'ROTANDO...',
  statusEpochRotated: (ep, n) => `EPOCA #${ep} ROTADA (${n} DISPOSITIVOS)`,
  statusEpochRotateErr: 'ERROR AL ROTAR CLAVE',
  vaultImportHead: 'Restaurar respaldo cifrado',
  vaultImportDesc: 'Importa un archivo .json exportado para recuperar tus claves privadas y de canales.',
  chooseVaultFileBtn: 'ELEGIR ARCHIVO VAULT',
  vaultFileSelected: (name) => `ARCHIVO: ${name}`,
  importVaultBtn: 'IMPORTAR',
  statusVaultImported: (n) => `BOVEDA RESTAURADA (${n} CLAVES DE CANAL)`,
  statusVaultImportErr: 'ERROR AL IMPORTAR BOVEDA',
  authRestoreVaultToggle: 'RESTAURAR BOVEDA DE CLAVES E2EE',
  revokeMemberBtn: 'REVOCAR',
  revokedTag: 'REVOCADO',
  confirmRevokeMember: (u) => `Revocar a @${u} permanentemente y rotar todas las claves de canal?`,
  statusMemberRevoked: (u) => `@${u} REVOCADO Y CLAVES ROTADAS`,
  pullRequestsBtn: (n) => `PULL REQUESTS (${n})`,
  newPrBtn: '+ NUEVO PR',
  createPrTitle: 'ABRIR PULL REQUEST LOCAL',
  prTitlePlaceholder: 'Titulo del PR (ej. Rotacion de claves)',
  prDescPlaceholder: 'Descripcion opcional de cambios...',
  sourceBranchLabel: 'RAMA ORIGEN',
  targetBranchLabel: 'RAMA DESTINO',
  openPrBtn: 'ABRIR PULL REQUEST ->',
  mergePrBtn: 'FUSIONAR PR ->',
  mergingPrBtn: 'FUSIONANDO...',
  closePrBtn: 'CERRAR PR',
  allPrsBtn: 'TODOS LOS PRS',
  noPrsYet: 'Aun no hay Pull Requests. Crea una rama secundaria y pulsa + NUEVO PR.',
  prStatusLabel: (s) => (s === 'merged' ? 'FUSIONADO' : s === 'closed' ? 'CERRADO' : 'ABIERTO'),
  prCommitsCount: (n) => `${n} commit(s) por delante`,
  statusPrCreated: (n) => `PR #${n} ABIERTO`,
  statusPrMerged: (n, sha) => `PR #${n} FUSIONADO -> ${sha}`,
  statusPrClosed: (n) => `PR #${n} CERRADO`,
  inspectPrBtn: 'VER PR ->',
  needTwoBranchesHint: 'Se requieren al menos 2 ramas. Crea una rama secundaria primero.',
  replyBtn: 'RESPONDER',
  replyingTo: (u, seq) => `RESPONDIENDO A @${u} (SEQ:${seq})`,
  cmdPaletteBtn: '[CTRL+K]',
  cmdPalettePlaceholder: 'Buscar mensajes descifrados, canales, repos o acciones...',
  cmdZeroKnowledgeBadge: 'BUSQUEDA LOCAL ZERO-KNOWLEDGE',
  cmdGroupMessages: 'MENSAJES DESCIFRADOS (EN MEMORIA)',
  cmdGroupChannels: 'CANALES',
  cmdGroupRepos: 'REPOSITORIOS GIT',
  cmdGroupActions: 'ACCIONES RAPIDAS',
  cmdNoMatches: 'Sin resultados en la memoria local o espacio de trabajo.',
  cmdActionRotateKey: 'Rotar clave del canal actual (Epoca +1)',
  cmdActionNewRepo: 'Crear nuevo repositorio Git bare',
  cmdActionNewChannel: 'Crear nuevo canal E2EE',
  cmdActionAccessVault: 'Abrir claves SSH y boveda E2EE',
  cmdActionDesktopNode: 'Abrir configuracion del nodo Desktop',
  cmdShortcutHint: 'ENTER para abrir | ESC para cerrar',
};

const RU: Translations = {
  play: 'ИГРАТЬ',
  pause: 'ПАУЗА',
  decryptFailed: 'ОШИБКА РАСШИФРОВКИ',
  decrypting: 'РАСШИФРОВКА...',
  decryptAndStream: 'РАСШИФРОВАТЬ',
  save: 'СКАЧАТЬ',
  decryptErrPrefix: '[ОШИБКА]',
  decryptingChunks: (n) => `РАСШИФРОВКА ${n} ЧАНК(ОВ) AES-256-GCM...`,
  attachmentVerified: (sha) =>
    `Зашифрованный файл проверен (SHA-256: ${sha}...). Нажмите СКАЧАТЬ.`,
  mediaKindLabel: (k) =>
    k === 'voice' ? 'ГОЛОС' : k === 'image' ? 'ФОТО' : k === 'video' ? 'ВИДЕО' : 'ФАЙЛ',

  nodeLocalBadge: '[УЗЕЛ: ЛОКАЛ]',
  nodeRemoteBadge: '[УЗЕЛ: СЕРВЕР]',
  nodeSettingsTooltip: 'Настройки узла, языка, автозапуска и трея',
  winMinimize: 'Свернуть',
  winMaximize: 'Развернуть',
  winRestore: 'Восстановить',
  winCloseToTray: 'Свернуть в фон (трей)',
  desktopAuthBarTitle: 'DEVBUNKER DESKTOP',
  desktopModalTitle: 'НАСТРОЙКИ DESKTOP-УЗЛА И ФОНОВОГО РЕЖИМА',
  close: 'ЗАКРЫТЬ',
  interfaceLanguage: 'ЯЗЫК ИНТЕРФЕЙСА',
  connectionMode: 'РЕЖИМ ПОДКЛЮЧЕНИЯ',
  localEmbeddedServer: 'ЛОКАЛЬНЫЙ СЕРВЕР',
  remoteTeamBunker: 'УДАЛЁННЫЙ СЕРВЕР КОМАНДЫ',
  remoteServerUrlLabel: 'URL удалённого сервера DevBunker',
  connecting: 'ПОДКЛЮЧЕНИЕ...',
  connectBtn: 'ПОДКЛЮЧИТЬ ->',
  switchFailed: 'Не удалось переключить режим',
  connectionFailed: 'Ошибка подключения',
  localServerStatusDir: 'СТАТУС ЛОКАЛЬНОГО СЕРВЕРА И ПАПКА ДАННЫХ',
  openDataFolder: 'ОТКРЫТЬ ПАПКУ ДАННЫХ',
  restartLocalServer: 'ПЕРЕЗАПУСТИТЬ СЕРВЕР',
  localServerRestarted: 'ЛОКАЛЬНЫЙ СЕРВЕР ПЕРЕЗАПУЩЕН',
  autoStartTitle: (platform) =>
    platform === 'darwin'
      ? 'Запускать вместе с macOS (в фоне)'
      : platform === 'win32'
      ? 'Запускать вместе с Windows (в фоне)'
      : 'Запускать при входе в систему (в фоне)',
  autoStartDesc: (platform) =>
    platform === 'darwin'
      ? 'Сворачивается в верхний Menu Bar и Dock при закрытии окна'
      : 'Сворачивается в панель фоновых значков (трей) при закрытии окна',
  on: 'ВКЛ',
  off: 'ВЫКЛ',
  quitStopServer: 'Полностью выйти (Остановить сервер)',

  airGap: 'AIR-GAP',
  onWord: 'ВКЛ',
  offWord: 'ВЫКЛ',
  initBunkerTitle: 'ИНИЦИАЛИЗАЦИЯ БУНКЕРА',
  authTitle: 'АВТОРИЗАЦИЯ',
  initBunkerDesc:
    'Создайте аккаунт Владельца (Owner), локальные E2EE-ключи и первый Git-репозиторий.',
  authDesc: 'Локальный E2EE командный мессенджер и встроенный Git-сервер.',
  tabSignIn: '01 / Вход',
  tabJoinInvite: '02 / По инвайту',
  handleLabel: 'Логин / Никнейм',
  displayNameLabel: 'Отображаемое имя',
  passphraseLabel: 'Пароль (Argon2id-64MB)',
  min8Chars: 'Минимум 8 символов',
  inviteTokenLabel: 'Токен доступа / Инвайт',
  derivingKeys: 'ГЕНЕРАЦИЯ КЛЮЧЕЙ...',
  provisionOwnerBtn: 'СОЗДАТЬ OWNER И ЗАПУСТИТЬ ->',
  unlockSessionBtn: 'ВОЙТИ В СЕССИЮ ->',
  verifyJoinBtn: 'ПРОВЕРИТЬ ИНВАЙТ И ВОЙТИ ->',
  deviceFingerprintLabel: 'ОТПЕЧАТОК КЛЮЧА УСТРОЙСТВА (SHA-256)',
  webCryptoErr: 'WebCrypto недоступен. Откройте через localhost или HTTPS.',
  authFailed: 'Ошибка входа',

  tabMessenger: '[01 // МЕССЕНДЖЕР]',
  tabGitForge: (n) => `[02 // GIT СЕРВЕР (${n})]`,
  tabAccessSsh: '[03 // КЛЮЧИ И SSH]',
  lockBtn: 'ВЫЙТИ',
  statusReady: 'ГОТОВ',
  statusEnvelopeSent: 'E2EE-СООБЩЕНИЕ ОТПРАВЛЕНО',
  statusSendErr: 'ОШИБКА ОТПРАВКИ',
  statusSnippetCopied: 'КОД СКОПИРОВАН',
  statusHttpCopied: 'HTTP-ССЫЛКА СКОПИРОВАНА',
  statusSshCopied: 'SSH-ССЫЛКА СКОПИРОВАНА',
  statusSshRegistered: 'SSH-КЛЮЧ ДОБАВЛЕН',
  statusInvalidSshKey: 'НЕКОРРЕКТНЫЙ SSH-КЛЮЧ',
  statusSshRevoked: 'SSH-КЛЮЧ ОТОЗВАН',
  statusPassphraseShort: 'ПАРОЛЬ ДОЛЖЕН БЫТЬ НЕ КОРОЧЕ 8 СИМВОЛОВ',
  statusVaultExported: 'РЕЗЕРВНАЯ КОПИЯ КЛЮЧЕЙ СОХРАНЕНА',
  statusMicUnavailable: 'МИКРОФОН НЕДОСТУПЕН',
  statusMicDenied: 'ДОСТУП К МИКРОФОНУ ЗАПРЕЩЁН',
  statusMediaDispatched: (k) =>
    `E2EE-${k === 'voice' ? 'ГОЛОС' : k === 'image' ? 'ФОТО' : k === 'video' ? 'ВИДЕО' : 'ФАЙЛ'} ОТПРАВЛЕН`,
  statusMediaFailed: 'ОШИБКА ЗАГРУЗКИ МЕДИА',
  statusStrippingExif: 'ЛОКАЛЬНАЯ ОЧИСТКА EXIF-МЕТАДАННЫХ...',
  statusInitUpload: (fn) => `ПОДГОТОВКА ЗАГРУЗКИ (${fn})...`,
  statusUploadingChunk: (i, tot) => `ШИФРОВАНИЕ И ЗАГРУЗКА ЧАНКА ${i}/${tot}...`,
  statusFileTooLarge: (maxStr) => `Файл превышает лимит (${maxStr})`,
  statusCommitted: (sha, slug, br) => `КОММИТ ${sha} -> ${slug}:${br}`,
  statusCommitShort: (sha) => `КОММИТ ${sha}`,
  statusCommitFailed: 'ОШИБКА GIT-КОММИТА',
  statusCommitFetchFailed: 'НЕ УДАЛОСЬ ЗАГРУЗИТЬ КОММИТ',
  statusRepoInit: (slug) => `РЕПО СОЗДАН // ${slug}.git`,
  statusRepoCreateErr: 'ОШИБКА СОЗДАНИЯ РЕПО',
  statusChannelErr: 'ОШИБКА КАНАЛА',
  statusInviteCopied: (c) => `ИНВАЙТ СКОПИРОВАН // ${c}`,
  statusInviteErr: 'ОШИБКА ИНВАЙТА',
  statusBlobReadErr: 'ОШИБКА ЧТЕНИЯ ФАЙЛА',
  statusGitPushed: (slug, br, via) => `GIT PUSH // ${slug}:${br} (${via})`,
  awaitingEpochKey: 'ОЖИДАНИЕ КЛЮЧА КАНАЛА',
  keyEpochMismatch: 'КЛЮЧ / ЭПОХА НЕ СОВПАДАЕТ',
  channelE2eeUnavailable: 'E2EE-ключ канала недоступен',
  sovereignNodeFooter: 'АВТОНОМНЫЙ SELF-HOSTED УЗЕЛ',
  cipherLabel: 'ШИФР',
  deviceFpLabel: 'УСТР_FP',
  decryptedPreviewAlt: 'Расшифрованное превью',

  channelsHead: (n) => `Каналы (${n})`,
  newBtn: '+ НОВЫЙ',
  channelSlugPlaceholder: 'имя (напр. backend-core)',
  topicPlaceholder: 'Тема канала',
  typeRepoChannel: 'ТИП: КАНАЛ РЕПОЗИТОРИЯ',
  typeTeamChannel: 'ТИП: КАНАЛ КОМАНДЫ',
  createChannelBtn: 'СОЗДАТЬ КАНАЛ',
  gitReposHead: 'Git-репозитории',
  plusRepoBtn: '+ РЕПО',
  noBareReposYet: 'Репозиториев пока нет. Нажмите + РЕПО или Push to Repo на коде в чате.',
  emptyTag: 'ПУСТО',
  rosterHead: (n) => `Команда (${n})`,
  plusInviteBtn: '+ ИНВАЙТ',
  tokenPrefix: 'КОД',
  selectChannel: '// ВЫБЕРИТЕ КАНАЛ',
  repoBtn: (slug) => `РЕПО: ${slug}.git ->`,
  epochBadge: (e) => `ЭПОХА #${e}`,
  channelReadyHint:
    '[КАНАЛ ГОТОВ] Включено сквозное шифрование E2EE. Прикрепите код кнопкой [+ КОД] и закоммитьте в Git через [В РЕПО].',
  rawBtn: 'RAW',
  hideRawBtn: 'СКРЫТЬ RAW',
  copyBtn: 'КОПИРОВАТЬ',
  pushToRepoBtn: 'В РЕПО ->',
  targetRepoLabel: 'ЦЕЛЕВОЙ РЕПОЗИТОРИЙ',
  autoInitPlaceholder: 'core-repo (создастся сам)',
  branchAndModeLabel: 'ВЕТКА И РЕЖИМ',
  modeFile: 'ФАЙЛ',
  modePatch: 'ПАТЧ',
  repoFilePathLabel: 'ПУТЬ К ФАЙЛУ В РЕПО',
  unifiedGitApplyLabel: 'UNIFIED GIT APPLY',
  pathsFromDiff: '(пути берутся из diff)',
  commitMsgPlaceholder: 'Сообщение коммита...',
  committingBtn: 'КОММИТ...',
  commitAndSyncBtn: 'ЗАКОММИТИТЬ ->',
  inspectDiffBtn: 'СМОТРЕТЬ DIFF ->',
  ciphertextLabel: 'ШИФРОТЕКСТ (AES-256-GCM)',
  signatureLabel: 'ПОДПИСЬ (ECDSA-P256)',
  recPrefix: 'ЗАП',
  cancelBtn: 'ОТМЕНА',
  sendVoiceBtn: 'ОТПРАВИТЬ ГОЛОС ->',
  pasteCodePlaceholder: 'Вставьте исходный код или unified diff...',
  codeBtnOpen: '[+ КОД]',
  codeBtnClose: '[- КОД]',
  mediaBtn: '[+ МЕДИА]',
  mediaBtnTooltip: 'Прикрепить зашифрованное фото, видео или файл (скриншоты можно вставлять по Ctrl+V)',
  micBtn: '[МИКР]',
  stopBtn: '[СТОП]',
  micBtnTooltip: 'Записать зашифрованное голосовое сообщение',
  composerPlaceholder: (slug) =>
    `Напишите сообщение, код или вставьте скриншот (Ctrl+V) в //${slug}...`,
  encryptingBtn: 'ШИФРОВАНИЕ',
  sendBtn: 'ОТПРАВИТЬ ->',
  nodeTelemetryHead: 'Телеметрия узла',
  specVersion: 'ВЕРСИЯ',
  specDbDriver: 'БАЗА_ДАННЫХ',
  specMediaStore: 'МЕДИА_ДИСК',
  specRepos: 'РЕПОЗИТОРИИ',
  specCiphertexts: 'ШИФР_СООБЩ',
  specHeapMem: 'ПАМЯТЬ_RAM',
  specOutbound: 'ИСХОДЯЩИЙ',
  airGapZeroKb: '0.0 KB (AIR-GAP)',
  verifiedEndpointsHead: (n) => `Устройства канала (${n})`,

  bareReposHead: 'Git-репозитории',
  repoSlugPlaceholder: 'имя-репо',
  descPlaceholder: 'Описание',
  initBareRepoBtn: 'СОЗДАТЬ РЕПОЗИТОРИЙ',
  initTag: 'НОВ',
  noRepoSelected:
    'Репозиторий не выбран. Нажмите [+ НОВЫЙ] слева, чтобы создать локальный bare-репозиторий.',
  defaultRepoDesc: 'Локальный автономный Git-репозиторий',
  openE2eeChannelBtn: 'ОТКРЫТЬ E2EE-КАНАЛ ->',
  plusCommitFileBtn: '+ ДОБАВИТЬ ФАЙЛ',
  smartHttpLabel: 'Git Smart HTTP Клон / Пуш',
  builtInSshLabel: 'Встроенный SSH Клон / Пуш',
  filesAndTreeBtn: 'ФАЙЛЫ И ДЕРЕВО',
  commitsBtn: (n) => `КОММИТЫ (${n})`,
  branchLabel: 'ВЕТКА:',
  filePathInRepoLabel: (slug, br) => `Путь файла в ${slug}.git (${br})`,
  fileContentsLabel: 'Содержимое файла',
  commitToBranchBtn: (br) => `ЗАКОММИТИТЬ В ${br.toUpperCase()} ->`,
  backToTreeBtn: 'НАЗАД К ФАЙЛАМ',
  emptyBranchHintPrefix: 'В ветке',
  emptyBranchHintMiddle: 'пока нет коммитов. Отправьте код через',
  emptyBranchHintOr: ', нажмите',
  emptyBranchHintSuffix: 'сверху или кнопку В РЕПО прямо из чата.',
  colType: 'Тип',
  colName: 'Имя',
  colMode: 'Режим',
  colSize: 'Размер',
  dirTag: '[ПАПКА]',
  fileTag: '[ФАЙЛ]',
  byAuthor: (a) => `от ${a}`,
  allCommitsBtn: 'ВСЕ КОММИТЫ',
  emptyDiff: '(пустой diff)',
  colSha: 'Хеш',
  colSubject: 'Коммит',
  colAuthor: 'Автор',
  colTime: 'Время',

  securityVaultHeading: '// БЕЗОПАСНОСТЬ, SSH И ХРАНИЛИЩЕ E2EE-КЛЮЧЕЙ',
  sshKeysHead: (port) => `Публичные SSH-ключи Git (Порт ${port})`,
  keyLabel: 'Название ключа',
  keyLabelPlaceholder: 'Workstation Ed25519',
  publicKeyLabel: 'Публичный ключ OpenSSH (ssh-ed25519 / ssh-rsa)',
  registerSshBtn: 'ДОБАВИТЬ SSH-КЛЮЧ',
  revokeBtn: 'ОТОЗВАТЬ',
  inviteTokensHead: 'Инвайты для команды',
  inviteTokensDesc: 'Создайте одноразовый или многоразовый токен, чтобы пригласить коллег на узел.',
  generateInviteBtn: 'СОЗДАТЬ ИНВАЙТ-ТОКЕН',
  vaultBackupHead: 'Резервное копирование ключей E2EE',
  vaultBackupDesc:
    'Экспортируйте приватные ключи устройства и каналов под паролем через PBKDF2-SHA256 (210 000 раундов) + AES-256-GCM.',
  vaultPassPlaceholder: 'Пароль архива (8+ символов)',
  exportBtn: 'ЭКСПОРТ',

  rotateKeyBtn: 'СМЕНИТЬ КЛЮЧ',
  rotatingKeyBtn: 'РОТАЦИЯ...',
  statusEpochRotated: (ep, n) => `ЭПОХА #${ep} ОБНОВЛЕНА (${n} УСТР.)`,
  statusEpochRotateErr: 'ОШИБКА РОТАЦИИ КЛЮЧА',
  vaultImportHead: 'Восстановить E2EE-ключи из бэкапа',
  vaultImportDesc: 'Импортируйте сохранённый .json-архив, чтобы восстановить ключи устройства и всех каналов.',
  chooseVaultFileBtn: 'ВЫБРАТЬ ФАЙЛ БЭКАПА',
  vaultFileSelected: (name) => `ФАЙЛ: ${name}`,
  importVaultBtn: 'ИМПОРТ',
  statusVaultImported: (n) => `КЛЮЧИ ВОССТАНОВЛЕНЫ (${n} КЛЮЧЕЙ КАНАЛОВ)`,
  statusVaultImportErr: 'ОШИБКА ИМПОРТА ХРАНИЛИЩА',
  authRestoreVaultToggle: 'ВОССТАНОВИТЬ E2EE-КЛЮЧИ ИЗ ФАЙЛА',
  revokeMemberBtn: 'ИСКЛЮЧИТЬ',
  revokedTag: 'ОТОЗВАН',
  confirmRevokeMember: (u) => `Отозвать доступ у @${u} и автоматически сменить ключи всех каналов (Forward Secrecy)?`,
  statusMemberRevoked: (u) => `@${u} ОТОЗВАН, КЛЮЧИ КАНАЛОВ СМЕНЕНЫ`,
  pullRequestsBtn: (n) => `PULL REQUESTS (${n})`,
  newPrBtn: '+ НОВЫЙ PR',
  createPrTitle: 'СОЗДАТЬ ЛОКАЛЬНЫЙ PULL REQUEST',
  prTitlePlaceholder: 'Название PR (напр. Добавить ротацию ключей)',
  prDescPlaceholder: 'Краткое описание изменений (необязательно)...',
  sourceBranchLabel: 'ВЕТКА-ИСТОЧНИК',
  targetBranchLabel: 'ЦЕЛЕВАЯ ВЕТКА',
  openPrBtn: 'ОТКРЫТЬ PULL REQUEST ->',
  mergePrBtn: 'ВЛИТЬ PR ->',
  mergingPrBtn: 'СЛИЯНИЕ...',
  closePrBtn: 'ЗАКРЫТЬ PR',
  allPrsBtn: 'ВСЕ PR',
  noPrsYet: 'Pull Request-ов пока нет. Сделайте коммит в отдельную ветку и нажмите + НОВЫЙ PR.',
  prStatusLabel: (s) => (s === 'merged' ? 'ВЛИТ' : s === 'closed' ? 'ЗАКРЫТ' : 'ОТКРЫТ'),
  prCommitsCount: (n) => `Коммитов впереди: ${n}`,
  statusPrCreated: (n) => `PR #${n} СОЗДАН`,
  statusPrMerged: (n, sha) => `PR #${n} ВЛИТ -> ${sha}`,
  statusPrClosed: (n) => `PR #${n} ЗАКРЫТ`,
  inspectPrBtn: 'ОТКРЫТЬ PR ->',
  needTwoBranchesHint: 'Нужно минимум 2 ветки. Сначала отправьте коммит в отдельную feature-ветку.',
  replyBtn: 'ОТВЕТ',
  replyingTo: (u, seq) => `ОТВЕТ ДЛЯ @${u} (SEQ:${seq})`,
  cmdPaletteBtn: '[CTRL+K]',
  cmdPalettePlaceholder: 'Поиск по расшифрованным сообщениям, каналам, репо, командам...',
  cmdZeroKnowledgeBadge: 'ЛОКАЛЬНЫЙ ZERO-KNOWLEDGE ПОИСК',
  cmdGroupMessages: 'РАСШИФРОВАННЫЕ СООБЩЕНИЯ (В ПАМЯТИ)',
  cmdGroupChannels: 'КАНАЛЫ',
  cmdGroupRepos: 'GIT-РЕПОЗИТОРИИ',
  cmdGroupActions: 'БЫСТРЫЕ КОМАНДЫ',
  cmdNoMatches: 'Ничего не найдено в расшифрованной истории или рабочей области.',
  cmdActionRotateKey: 'Ротировать ключ текущего канала (Эпоха +1)',
  cmdActionNewRepo: 'Создать новый локальный bare Git-репозиторий',
  cmdActionNewChannel: 'Создать новый E2EE-канал',
  cmdActionAccessVault: 'Открыть SSH-ключи и E2EE-хранилище',
  cmdActionDesktopNode: 'Открыть настройки Desktop-узла',
  cmdShortcutHint: 'ENTER перейти | ESC закрыть',
};

export const TRANSLATIONS: Record<LangCode, Translations> = {
  de: DE,
  en: EN,
  es: ES,
  ru: RU,
};
