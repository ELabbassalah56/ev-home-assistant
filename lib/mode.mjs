// The ONE Private/Cloud switch of the server. Private is the default.
// A request may use the cloud ONLY when it asks for "cloud" AND this switch is on Cloud. The switch changes only
// by POST /api/mode (the Cloud button, after a confirm), starts as Private, and goes back to Private after
// 30 minutes without cloud use. So a page (or a second window) that sends "cloud" by mistake can not send
// anything out. (Privacy bug 2026-12-05: a page that showed Private sent cloud requests.)
export class ModeSwitch {
  constructor({ idleMs = 30 * 60 * 1000, now = () => Date.now(), log = console.log } = {}) {
    Object.assign(this, { idleMs, now, log });
    this.mode = 'private';
    this.lastCloudUse = 0;
  }

  // true when the switch is on Cloud (and was used in the last 30 minutes).
  on() {
    if (this.mode === 'cloud' && this.now() - this.lastCloudUse > this.idleMs) {
      this.mode = 'private';
      this.log('[privacy] 30 minutes without cloud use: back to Private.');
    }
    return this.mode === 'cloud';
  }

  set(mode) {
    this.mode = mode === 'cloud' ? 'cloud' : 'private';
    if (this.mode === 'cloud') this.lastCloudUse = this.now();
    return this.mode;
  }

  // May this request use the cloud? Only "cloud" (exactly) while the switch is on.
  allows(requested) {
    if (requested !== 'cloud') return false;
    if (!this.on()) return false;
    this.lastCloudUse = this.now();
    return true;
  }
}
