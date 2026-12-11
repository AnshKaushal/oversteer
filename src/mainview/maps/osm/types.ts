export type Pt = [number, number]

export interface OsmData {
  name: string
  halfM: number
  center: { lat: number; lon: number }
  roads: { c: string; pts: Pt[] }[]
  airside: { k: "runway" | "taxiway"; w: number; pts: Pt[] }[]
  aprons: { rings: Pt[][] }[]
  areas: { k: AreaKind; rings: Pt[][] }[]
  water: { w: number; pts: Pt[] }[]
  hedges: { pts: Pt[] }[]
  trees: Pt[]
}

export type AreaKind =
  | "wood"
  | "water"
  | "scrub"
  | "farm"
  | "grass"
  | "urban"
  | "industrial"
  | "airfield"

export const LC = {
  GRASS: 0,
  FARM: 1,
  WOOD: 2,
  URBAN: 3,
  WATER: 4,
  ROAD: 5,
  TRACK: 6,
  AIRSIDE: 7,
  SCRUB: 8,
  INDUSTRIAL: 9,
} as const

export const isPaved = (c: number) =>
  c === LC.ROAD || c === LC.AIRSIDE || c === LC.TRACK

export const ROAD_WIDTH: Record<string, number> = {
  motorway: 8,
  motorway_link: 5.5,
  trunk: 8,
  trunk_link: 5.5,
  primary: 7.5,
  primary_link: 5.5,
  secondary: 7,
  secondary_link: 5,
  tertiary: 6.5,
  tertiary_link: 5,
  unclassified: 6,
  residential: 6,
  living_street: 5,
  service: 4,
  track: 3.5,
}
