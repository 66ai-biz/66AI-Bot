#!/usr/bin/env node
"use strict";

/**
 * Runtime gate for Remotion projects without Playwright.
 *
 * Captures per-frame stills with `npx remotion still`, which drives the real
 * production render path (compositions evaluated at exact frames) — suitable
 * evidence for the runtime gate when the composition IS the production
 * timeline. For HTML/GSAP timelines use verify_timeline_playback.cjs instead.
 *
 * Usage:
 *   node capture_remotion_stills.cjs --project ./remotion --composition Replica \
 *     --start 0 --count 90 --every 1 --out ../analysis/runtime
 *   node capture_remotion_stills.cjs --project ./remotion --composition Replica \
 *     --frames 24,25,26,90,117 --out ../analysis/runtime
 */

const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");

function option(name, fallback) {
  const prefix = `--${name}=`;
  const arg = process.argv.find((v) => v.startsWith(prefix));
  return arg ? arg.slice(prefix.length) : fallback;
}

function required(name) {
  const value = option(name);
  if (value === undefined) throw new Error(`Missing required option --${name}=...`);
  return value;
}

function frameList(args) {
  if (args.frames) return args.frames.split(",").map((n) => parseInt(n, 10)).filter((n) => !Number.isNaN(n));
  const start = parseInt(option("start", "0"), 10);
  const count = parseInt(option("count", "1"), 10);
  const every = parseInt(option("every", "1"), 10);
  const frames = [];
  for (let f = start; f < start + count; f += Math.max(1, every)) frames.push(f);
  return frames;
}

async function main() {
  const project = path.resolve(required("project"));
  const composition = required("composition");
  const out = path.resolve(option("out", "analysis/runtime"));
  const frames = frameList({
    frames: option("frames"),
  });
  if (frames.length === 0) throw new Error("No frames to capture");

  fs.mkdirSync(out, { recursive: true });
  const npx = process.platform === "win32" ? "npx.cmd" : "npx";

  const captured = [];
  const failed = [];
  for (const frame of frames) {
    const file = path.join(out, `frame-${String(frame).padStart(6, "0")}.png`);
    try {
      execFileSync(
        npx,
        ["remotion", "still", composition, file, "--frame", String(frame), "--log=error"],
        { cwd: project, stdio: "pipe", encoding: "utf-8", timeout: 120000 }
      );
      captured.push(file);
      process.stdout.write(`captured frame ${frame}\n`);
    } catch (error) {
      failed.push({ frame, message: String(error.stderr || error.message).slice(0, 400) });
      process.stderr.write(`FAILED frame ${frame}: ${failed[failed.length - 1].message}\n`);
    }
  }

  const manifest = {
    project,
    composition,
    out,
    requested: frames.length,
    captured: captured.length,
    failed,
    frames: captured,
  };
  fs.writeFileSync(path.join(out, "stills-manifest.json"), JSON.stringify(manifest, null, 2));
  console.log(`\nCaptured ${captured.length}/${frames.length} stills -> ${out}`);
  if (failed.length > 0) process.exitCode = 1;
}

main();
