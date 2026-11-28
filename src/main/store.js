const fs = require('fs');
const path = require('path');

const DEFAULT_STATE = {
  settings: {
    autoStart: true,
    dockSide: 'right',
    dockYPercent: 48,
    hotkey: 'Alt+Space',
    everythingCliPath: '',
    webSearchUrl: 'https://www.google.com/search?q=',
  },
  todos: [],
  clipboard: [],
  shelf: [],
  pomodoro: {
    focusMins: 25,
    shortBreakMins: 5,
    longBreakMins: 15,
    completedSessions: 0,
  },
};

class Store {
  constructor(dataDir) {
    this.filePath = path.join(dataDir, 'axess-state.json');
    this.state = this._load();
  }

  _load() {
    try {
      if (fs.existsSync(this.filePath)) {
        const raw = JSON.parse(fs.readFileSync(this.filePath, 'utf8'));
        return {
          ...DEFAULT_STATE,
          ...raw,
          settings: { ...DEFAULT_STATE.settings, ...(raw.settings || {}) },
          pomodoro: { ...DEFAULT_STATE.pomodoro, ...(raw.pomodoro || {}) },
        };
      }
    } catch {
      // Fall back to defaults on corrupt state
    }
    return JSON.parse(JSON.stringify(DEFAULT_STATE));
  }

  save() {
    try {
      fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
      fs.writeFileSync(this.filePath, JSON.stringify(this.state, null, 2), 'utf8');
    } catch {
      // Ignore write errors
    }
  }

  get(key) {
    return key ? this.state[key] : this.state;
  }

  update(key, value) {
    this.state[key] = value;
    this.save();
    return this.state[key];
  }
}

module.exports = Store;
