/** Fixed-timestep loop: sim runs at a constant rate, render runs every animation frame. */
export class FixedLoop {
  readonly dt: number;
  private acc = 0;
  private last = 0;
  private raf = 0;
  paused = false;
  timeScale = 1;

  constructor(
    hz: number,
    private step: (dt: number) => void,
    private render: (alpha: number, frameDt: number) => void,
  ) {
    this.dt = 1 / hz;
  }

  start() {
    this.last = performance.now();
    const tick = (now: number) => {
      const frameDt = Math.min(0.1, (now - this.last) / 1000);
      this.last = now;
      if (!this.paused) {
        this.acc += frameDt * this.timeScale;
        let n = 0;
        while (this.acc >= this.dt && n < 8) {
          this.step(this.dt);
          this.acc -= this.dt;
          n++;
        }
        if (n === 8) this.acc = 0;
      }
      this.render(this.acc / this.dt, frameDt);
      this.raf = requestAnimationFrame(tick);
    };
    this.raf = requestAnimationFrame(tick);
  }

  stop() {
    cancelAnimationFrame(this.raf);
  }
}
