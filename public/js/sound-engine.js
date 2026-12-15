/**
 * 楚河象棋社 · Web Audio 擬真木質落子音效合成器
 */
(function (root) {
  'use strict';

  class SoundEngine {
    constructor() {
      this.enabled = true;
      this.volume = 0.8;
      this.ctx = null;
      this.masterGain = null;
    }

    setVolume(vol) {
      const clamped = Math.max(0, Math.min(1, Number(vol)));
      this.volume = Number.isFinite(clamped) ? clamped : 0.8;
      if (this.masterGain && this.ctx) {
        this.masterGain.gain.setValueAtTime(this.enabled ? this.volume : 0, this.ctx.currentTime);
      }
    }

    _ensureCtx() {
      if (!this.enabled || this.volume <= 0) return null;
      if (!this.ctx) {
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (!AudioCtx) return null;
        this.ctx = new AudioCtx();
        this.masterGain = this.ctx.createGain();
        this.masterGain.gain.setValueAtTime(this.volume, this.ctx.currentTime);
        this.masterGain.connect(this.ctx.destination);
      }
      if (this.ctx.state === 'suspended') {
        this.ctx.resume().catch(() => {});
      }
      this.masterGain.gain.setValueAtTime(this.volume, this.ctx.currentTime);
      return this.ctx;
    }

    playMove(isCapture = false) {
      const ctx = this._ensureCtx();
      if (!ctx) return;
      const now = ctx.currentTime;

      // 木棋敲擊木盤的低頻共鳴
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(isCapture ? 230 : 185, now);
      osc.frequency.exponentialRampToValueAtTime(isCapture ? 75 : 62, now + (isCapture ? 0.11 : 0.08));

      gain.gain.setValueAtTime(isCapture ? 0.36 : 0.25, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + (isCapture ? 0.12 : 0.085));

      osc.connect(gain);
      gain.connect(this.masterGain);
      osc.start(now);
      osc.stop(now + 0.13);

      // 瞬間清脆點擊聲
      const bufferSize = Math.floor(ctx.sampleRate * 0.025);
      const buffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
      const data = buffer.getChannelData(0);
      for (let i = 0; i < bufferSize; i++) {
        data[i] = (Math.random() * 2 - 1) * Math.exp(-i / (bufferSize * 0.22));
      }
      const noise = ctx.createBufferSource();
      noise.buffer = buffer;

      const filter = ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.value = isCapture ? 1500 : 1100;
      filter.Q.value = 1.4;

      const nGain = ctx.createGain();
      nGain.gain.setValueAtTime(isCapture ? 0.3 : 0.18, now);
      nGain.gain.exponentialRampToValueAtTime(0.001, now + 0.025);

      noise.connect(filter);
      filter.connect(nGain);
      nGain.connect(this.masterGain);
      noise.start(now);
    }

    playCheck() {
      const ctx = this._ensureCtx();
      if (!ctx) return;
      const now = ctx.currentTime;
      [523.25, 659.25].forEach((freq, idx) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, now + idx * 0.08);
        gain.gain.setValueAtTime(0.16, now + idx * 0.08);
        gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.08 + 0.22);
        osc.connect(gain);
        gain.connect(this.masterGain);
        osc.start(now + idx * 0.08);
        osc.stop(now + idx * 0.08 + 0.24);
      });
    }

    playGameEnd(isWin = true) {
      const ctx = this._ensureCtx();
      if (!ctx) return;
      const now = ctx.currentTime;
      const notes = isWin ? [392, 493.88, 587.33, 783.99] : [392, 349.23, 311.13];
      notes.forEach((freq, idx) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(freq, now + idx * 0.1);
        gain.gain.setValueAtTime(0.15, now + idx * 0.1);
        gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.1 + 0.35);
        osc.connect(gain);
        gain.connect(this.masterGain);
        osc.start(now + idx * 0.1);
        osc.stop(now + idx * 0.1 + 0.36);
      });
    }
  }

  root.SoundEngine = SoundEngine;
})(typeof self !== 'undefined' ? self : this);
