export interface TerrainConfig {
  cellM: number
  cells: number
  seaLevel: number
  erosionPasses: number
  smoothPasses: number
}

export interface RoadConfig {
  laneWidthM: number
  shoulderM: number
  maxGrade: number
  sampleM: number
  railDropM: number
}

export interface VegetationConfig {
  cellM: number
  jungleDensity: number
  grassDensity: number
  beachDensity: number
  rockDensity: number
  scale: { min: number; max: number }
  shadowM: number
}

export interface StreamingConfig {
  chunkCells: number
  lodDistM: readonly number[]
  keepM: number
  buildPerFrame: number
  maxViewM: number
}

export interface JungleConfig {
  seed: number
  terrain: TerrainConfig
  roads: RoadConfig
  vegetation: VegetationConfig
  streaming: StreamingConfig
}

export const DEFAULT_JUNGLE_CONFIG: JungleConfig = {
  seed: 7731,
  terrain: {
    cellM: 6,
    cells: 1024,
    seaLevel: 0,
    erosionPasses: 28,
    smoothPasses: 2,
  },
  roads: {
    laneWidthM: 4.2,
    shoulderM: 1.4,
    maxGrade: 0.115,
    sampleM: 3,
    railDropM: 2.4,
  },
  vegetation: {
    cellM: 128,
    jungleDensity: 1 / 75,
    grassDensity: 1 / 700,
    beachDensity: 1 / 500,
    rockDensity: 1 / 2600,
    scale: { min: 0.85, max: 1.5 },
    shadowM: 110,
  },
  streaming: {
    chunkCells: 32,
    lodDistM: [420, 950, 1900],
    keepM: 3400,
    buildPerFrame: 2,
    maxViewM: 3600,
  },
}

export function createJungleConfig(
  o: Partial<{ seed: number }> = {},
): JungleConfig {
  return {
    ...DEFAULT_JUNGLE_CONFIG,
    seed: o.seed ?? DEFAULT_JUNGLE_CONFIG.seed,
  }
}
