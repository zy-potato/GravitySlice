export interface City {
  id: string
  name: string
  lat: number
  lng: number
}

export type PlaceKind = 'district' | 'campus' | 'landmark'

export interface Place {
  id: string
  cityId: string
  /** 短名，不含城市前缀 */
  name: string
  kind: PlaceKind
  aliases?: string[]
  lat: number
  lng: number
}
