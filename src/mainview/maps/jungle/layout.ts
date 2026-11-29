import type { EdgeSpec, RingSpec } from "./network"

export type SiteKind =
  | "town"
  | "village"
  | "industrial"
  | "resort"
  | "quarry"
  | "lodge"
  | "lighthouse"
  | "summit"

export interface Site {
  id: string
  name: string
  kind: SiteKind
  x: number
  z: number
  r: number
  yaw: number
}

export const SITES: readonly Site[] = [
  {
    id: "harbor",
    name: "Port Verde",
    kind: "town",
    x: -100,
    z: 1290,
    r: 115,
    yaw: 0,
  },
  {
    id: "cove",
    name: "Palm Cove",
    kind: "resort",
    x: -1600,
    z: 230,
    r: 90,
    yaw: 1.2,
  },
  {
    id: "village",
    name: "Calder Village",
    kind: "village",
    x: -1150,
    z: 60,
    r: 85,
    yaw: 0.4,
  },
  {
    id: "mill",
    name: "Eastgate Mill",
    kind: "industrial",
    x: 1000,
    z: -680,
    r: 115,
    yaw: 0.2,
  },
  {
    id: "port",
    name: "Port Sable",
    kind: "town",
    x: 1250,
    z: -800,
    r: 90,
    yaw: -0.5,
  },
  {
    id: "quarry",
    name: "Red Rock Quarry",
    kind: "quarry",
    x: 700,
    z: -760,
    r: 75,
    yaw: 0.8,
  },
  {
    id: "lodge",
    name: "Lake Lodge",
    kind: "lodge",
    x: 1090,
    z: 545,
    r: 62,
    yaw: 0,
  },
  {
    id: "light",
    name: "Cape Light",
    kind: "lighthouse",
    x: 1830,
    z: 1575,
    r: 45,
    yaw: 0,
  },
  {
    id: "summit",
    name: "Calder Summit",
    kind: "summit",
    x: -560,
    z: -140,
    r: 30,
    yaw: 0,
  },
]

export const RING: RingSpec = {
  id: "ring",
  name: "Coastal Highway",
  half: 4.6,
  offsetM: 230,
  waypoints: 58,
}

const at = (id: string): [number, number] => {
  const s = SITES.find((q) => q.id === id)!
  return [s.x, s.z]
}

export const EDGES: readonly EdgeSpec[] = [
  {
    id: "spur-harbor",
    name: "Harbor Street",
    paved: true,
    half: 4.2,
    via: [{ join: at("harbor") }, { at: at("harbor") }],
  },
  {
    id: "valley",
    name: "Valley Road",
    paved: true,
    half: 4.4,
    via: [
      { join: [-100, 1260] },
      { at: [250, 820] },
      { at: [800, 600] },
      { at: at("lodge") },
    ],
  },
  {
    id: "jungle",
    name: "Jungle Road",
    paved: true,
    half: 4.0,
    via: [{ join: at("cove") }, { at: at("village") }],
  },
  {
    id: "pass",
    name: "Calder Pass",
    paved: true,
    half: 4.2,
    via: [{ join: at("village") }, { at: [-420, 160] }, { at: [780, 60] }],
    tunnel: true,
  },
  {
    id: "summit",
    name: "Summit Road",
    paved: true,
    half: 3.6,
    via: [{ join: [-420, 150] }, { at: at("summit") }],
    maxGrade: 0.085,
  },
  {
    id: "lake",
    name: "Lakeshore Road",
    paved: true,
    half: 4.0,
    via: [{ join: [780, 60] }, { at: [900, 330] }, { join: at("lodge") }],
  },
  {
    id: "gorge",
    name: "Gorge Road",
    paved: true,
    half: 4.0,
    via: [{ join: at("lodge") }, { join: [1617, 205] }],
  },
  {
    id: "highland",
    name: "Highland Road",
    paved: true,
    half: 4.2,
    via: [{ join: [780, 60] }, { at: [880, -330] }, { at: at("mill") }],
  },
  {
    id: "portroad",
    name: "Bay Road",
    paved: true,
    half: 4.2,
    via: [{ join: at("mill") }, { at: at("port") }],
  },
  {
    id: "spur-port",
    name: "Sable Quay",
    paved: true,
    half: 4.0,
    via: [{ join: at("port") }, { at: at("port") }],
  },
  {
    id: "quarry",
    name: "Quarry Track",
    paved: false,
    half: 3.0,
    via: [{ join: at("mill") }, { at: at("quarry") }],
  },
  {
    id: "lighthouse",
    name: "Lighthouse Road",
    paved: true,
    half: 3.6,
    via: [{ join: at("light") }, { at: at("light") }],
  },
  {
    id: "beach",
    name: "Beach Track",
    paved: false,
    half: 3.0,
    via: [{ join: [-1700, -300] }, { at: [-1780, -380] }],
  },
]

export interface Pullout {
  id: string
  kind: "viewpoint" | "gas" | "parking"
  near: [number, number]
  side: 1 | -1
  label: string
}

export const PULLOUTS: readonly Pullout[] = [
  {
    id: "vp-falls",
    kind: "viewpoint",
    near: [1560, 330],
    side: 1,
    label: "Falls Overlook",
  },
  {
    id: "vp-gorge",
    kind: "viewpoint",
    near: [1540, 188],
    side: -1,
    label: "Gorge Lookout",
  },
  {
    id: "vp-cliffs",
    kind: "viewpoint",
    near: [-300, -1150],
    side: 1,
    label: "North Cliffs",
  },
  {
    id: "gas-valley",
    kind: "gas",
    near: [250, 820],
    side: 1,
    label: "Valley Fuel",
  },
  {
    id: "pk-tunnel",
    kind: "parking",
    near: [-760, 90],
    side: -1,
    label: "Pass Trailhead",
  },
  {
    id: "pk-lake",
    kind: "parking",
    near: [1090, 400],
    side: 1,
    label: "Lake Picnic Area",
  },
]

export const BRIDGE_NAMES = ["Falls Bridge", "Gorge Bridge", "Mouth Bridge"]
