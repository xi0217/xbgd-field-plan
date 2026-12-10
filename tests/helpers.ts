/* ----------------------------------------------------------------------------
 * helpers.ts — 测试用的场景构造器（非测试文件，不会被 vitest 当用例跑）
 * --------------------------------------------------------------------------*/

import type { Cell, CropId, Quality, Scene, SceneId, Zone } from '../src/core/types'

export function emptyScene(cols: number, rows: number, scene: SceneId = 'crop'): Scene {
  return {
    scene,
    cols,
    rows,
    cells: Array.from({ length: cols * rows }, (): Cell => ({ kind: 'empty' })),
    zones: [],
  }
}

export function plantAt(
  scene: Scene,
  x: number,
  y: number,
  crop: CropId,
  quality: Quality = 'normal',
  matured = true,
): void {
  scene.cells[y * scene.cols + x] = { kind: 'planted', crop, quality, matured }
}

/** 整片铺满同一品种 */
export function fillAll(scene: Scene, crop: CropId, quality: Quality = 'normal', matured = true): void {
  for (let y = 0; y < scene.rows; y++) {
    for (let x = 0; x < scene.cols; x++) plantAt(scene, x, y, crop, quality, matured)
  }
}

export function zone(id: string, x: number, y: number, cols: number, rows: number, fieldType?: Zone['fieldType']): Zone {
  return { id, x, y, cols, rows, ...(fieldType ? { fieldType } : {}) }
}
