// The live tuner: microphone -> analyser node -> PitchAnalyser -> screen.
import * as Tone from "tone";
import { FFT_SIZE, PitchAnalyser, type Frame } from "./analysis";
import type { Settings } from "./settings";

export type TunerSettings = Pick<Settings, "a4" | "smoothing" | "minLevelDb" | "echoCancel">;

export class Tuner {
  private stream: MediaStream | null = null;
  private source: MediaStreamAudioSourceNode | null = null;
  private analyser: AnalyserNode | null = null;
  private raf = 0;
  private readonly buf = new Float32Array(FFT_SIZE);
  private readonly pitch: PitchAnalyser;
  onFrame: ((f: Frame) => void) | null = null;
  /** A failure after start (a bad buffer, say). The loop keeps running. */
  onError: ((err: Error) => void) | null = null;

  constructor(public settings: TunerSettings) {
    this.pitch = new PitchAnalyser(settings, FFT_SIZE);
  }

  get listening(): boolean {
    return this.stream !== null;
  }

  /** False while the phone has the audio engine paused; the mic hears nothing then. */
  get audioRunning(): boolean {
    return this.analyser?.context.state === "running";
  }

  /** Call from any tap: a paused audio engine may only restart inside a tap. */
  wake(): void {
    const ctx = this.analyser?.context as AudioContext | undefined;
    if (ctx && ctx.state !== "running") void ctx.resume().catch(() => {});
  }

  /** Call from a tap. Throws an Error with a message fit to show the singer. */
  async start(): Promise<void> {
    if (this.stream) return;
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error(
        window.isSecureContext
          ? "This browser can't use the microphone."
          : "The microphone only works over a secure (https) link.",
      );
    }
    const started = Tone.start();
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          // Echo cancellation lets the tuner ignore the warmup coming out of
          // the phone's own speaker. Noise suppression and auto gain stay off:
          // they smear held notes, which is exactly what a singer sustains.
          echoCancellation: this.settings.echoCancel,
          noiseSuppression: false,
          autoGainControl: false,
        },
      });
    } catch (err) {
      const name = (err as DOMException)?.name;
      if (name === "NotAllowedError" || name === "SecurityError") {
        throw new Error("Microphone access is blocked. Allow it in the browser's site settings, then tap Start again.");
      }
      if (name === "NotFoundError") throw new Error("No microphone was found.");
      throw new Error("Couldn't open the microphone.");
    }
    // iPhone can park the audio engine ("interrupted") as the mic opens, and
    // then its resume promise never settles. Waiting on it froze the Start
    // button, so wait a moment at most, then carry on and keep nudging it.
    await Promise.race([started.catch(() => {}), new Promise((r) => setTimeout(r, 1500))]);
    const ctx = Tone.getContext().rawContext as AudioContext;
    this.stream = stream;
    this.source = ctx.createMediaStreamSource(stream);
    this.analyser = ctx.createAnalyser();
    this.analyser.fftSize = FFT_SIZE;
    this.analyser.smoothingTimeConstant = 0;
    this.source.connect(this.analyser);
    this.pitch.reset();
    this.wake();
    this.loop();
  }

  stop(): void {
    cancelAnimationFrame(this.raf);
    this.source?.disconnect();
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
    this.source = null;
    this.analyser = null;
    this.onFrame?.({ reading: null, level: -Infinity });
  }

  /** Reopen the mic so a changed echo-cancellation setting takes effect. */
  async restart(): Promise<void> {
    if (!this.listening) return;
    this.stop();
    await this.start();
  }

  private loop = (): void => {
    const a = this.analyser;
    if (!a) return;
    // Schedule the next frame first, so one bad frame can't stop the tuner.
    this.raf = requestAnimationFrame(this.loop);
    try {
      a.getFloatTimeDomainData(this.buf);
      this.onFrame?.(this.pitch.analyse(this.buf, a.context.sampleRate));
    } catch (err) {
      this.onError?.(err instanceof Error ? err : new Error(String(err)));
    }
  };
}
