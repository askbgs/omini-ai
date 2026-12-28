import { describe, expect, it } from 'vitest';
import { estimateImageCost, estimateVideoCost, type ImageCapabilities, type VideoCapabilities, type VideoChoice } from './index.js';

const image: ImageCapabilities = { aspectRatios: [], resolutions: ['1K', '4K'], qualities: [], maxPerRequest: 1, maxReferences: 4, transparent: false };
const line = (billable: string, unit: string, costUsd: number, variant: string | null = null) => ({ billable, unit, costUsd, variant });

describe('image prices', () => {
  it('uses the size asked for, counts every image, and adds references', () => {
    const pricing = [[line('output_image', 'image', 0.03, '1k'), line('output_image', 'image', 0.12, '4k'), line('input_reference', 'image', 0.01)]];
    expect(estimateImageCost(pricing, image, { count: 2, resolution: '1K', references: 0 })).toBeCloseTo(0.06);
    expect(estimateImageCost(pricing, image, { count: 1, resolution: '4K', references: 2 })).toBeCloseTo(0.14);
    expect(estimateImageCost(pricing, image, { count: 1, references: 0 })).toBeCloseTo(0.12); // size unknown: the higher price
  });
  it('takes the most expensive host, and covers the token prices measured for real models', () => {
    expect(estimateImageCost([[line('output_image', 'image', 0.03)], [line('output_image', 'image', 0.05)]], image, { count: 1, references: 0 })).toBe(0.05);
    expect(estimateImageCost([[line('output_image', 'token', 60e-6)]], image, { count: 1, references: 0 })).toBeGreaterThanOrEqual(0.0672); // gemini-3.1-flash-image
    expect(estimateImageCost([[line('output_image', 'token', 30e-6)]], { ...image, qualities: ['low', 'high'] }, { count: 1, quality: 'high', references: 0 })).toBeGreaterThanOrEqual(0.2108); // gpt-image-2
    expect(estimateImageCost([[line('something', 'moon', 1)]], image, { count: 1, references: 0 })).toBeNull();
  });
});

describe('video prices', () => {
  const c: VideoCapabilities = { aspectRatios: ['16:9', '9:16'], resolutions: ['720p', '1080p', '4K'], sizes: ['1280x720', '720x1280', '1920x1080'], durations: [4, 8], firstFrame: true, lastFrame: true, audio: true };
  const v: VideoChoice = { duration: 4, resolution: '720p', aspectRatio: '16:9', audio: false, mode: 'text', images: 0 };
  it('reads conditions from the names of the prices', () => {
    const veo = { duration_seconds_with_audio: '0.40', duration_seconds_without_audio: '0.20', duration_seconds_with_audio_4k: '0.60', duration_seconds_without_audio_4k: '0.40' };
    expect(estimateVideoCost(veo, c, v)).toBeCloseTo(0.8);
    expect(estimateVideoCost(veo, c, { ...v, audio: true, duration: 8 })).toBeCloseTo(3.2);
    expect(estimateVideoCost(veo, c, { ...v, audio: true, resolution: '4K' })).toBeCloseTo(2.4);
    expect(estimateVideoCost({ 'per-video-second': '0.50', 'per-video-second-1080p': '0.75' }, c, { ...v, resolution: '1080p' })).toBeCloseTo(3);
    expect(estimateVideoCost({ text_to_video_duration_seconds_720p: '0.1', image_to_video_duration_seconds_720p: '0.2' }, c, { ...v, mode: 'image', images: 1 })).toBeCloseTo(0.8);
  });
  it('takes the higher price when two apply', () => {
    expect(estimateVideoCost({ duration_seconds_with_audio: '0.168', text_to_video_duration_seconds_720p: '0.112' }, c, { ...v, audio: true })).toBeCloseTo(0.672);
  });
  it('handles cents, minimums, images and tokens', () => {
    expect(estimateVideoCost({ cents_per_second_output: '2', minimum_cents_per_generation: '10', cents_per_image_input: '1' }, c, { ...v, images: 1 })).toBeCloseTo(0.1);
    expect(estimateVideoCost({ video_tokens: '0.0000024', video_tokens_without_audio: '0.0000012' }, c, v)).toBeCloseTo(0.02592 * 4);
  });
  it('gives no price rather than a wrong one', () => {
    expect(estimateVideoCost({ video_to_video_duration_seconds: '0.1', mystery: '3' }, c, v)).toBeNull();
    expect(estimateVideoCost({}, c, v)).toBeNull();
  });
});
