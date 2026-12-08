// Aterus dashboard entry point. Loaded as a module after the xterm script.
import {onUnauthorized} from './api.js';
import {$} from './dom.js';
import {startPwa} from './pwa.js';
import {bindAttach} from './views/attach.js';
import {bindAuth, boot, claimPairCode, showAuth} from './views/auth.js';
import {bindCreate} from './views/create.js';
import {bindDevices} from './views/devices.js';
import {bindFiles, loadFiles} from './views/files.js';
import {bindTerminal} from './views/terminal.js';
import {refresh} from './views/workspace.js';

onUnauthorized(showAuth);
startPwa();
claimPairCode();
bindAuth();
bindCreate();
bindTerminal({refresh, loadFiles});
bindFiles();
bindDevices();
bindAttach();

boot().catch(error => {
  showAuth();
  $('auth-error').textContent = error.message;
});
