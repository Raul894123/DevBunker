import type { LangCode } from './i18n';

export interface DesktopState {
  mode: 'local' | 'remote';
  activeUrl: string;
  localUrl: string;
  remoteUrl: string;
  autoStart: boolean;
  isMaximized: boolean;
  serverRunning: boolean;
  dataDir: string;
  language: LangCode;
}

export interface DevBunkerDesktopBridge {
  isDesktop: boolean;
  platform: string;
  minimize: () => Promise<void>;
  toggleMaximize: () => Promise<boolean>;
  closeToTray: () => Promise<void>;
  quitApp: () => Promise<void>;
  getState: () => Promise<DesktopState>;
  switchMode: (opts: { mode: 'local' | 'remote'; remoteUrl?: string }) => Promise<DesktopState>;
  setAutoStart: (enabled: boolean) => Promise<boolean>;
  setLanguage: (lang: LangCode) => Promise<DesktopState>;
  openDataDir: () => Promise<void>;
  restartLocalServer: () => Promise<DesktopState>;
  onWindowState: (cb: (isMaximized: boolean) => void) => () => void;
}

declare global {
  interface Window {
    devbunkerDesktop?: DevBunkerDesktopBridge;
  }
}
