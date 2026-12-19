import path from 'node:path'
import { getDB, type DB } from '../database/index.ts'
import { LaunchboxProvider } from '../providers/launchbox.ts'
import { LibretroProvider } from '../providers/libretro.ts'
import type { ROMFile } from '../types/file.ts'
import { createQueryTracker, type QueryTracker } from '../utils.ts'

export interface IdentifyOptions {
  db?: DB
  tracker?: QueryTracker
}

export async function identify(platform: string, files: ROMFile[], options: IdentifyOptions = {}) {
  const db = options.db || getDB()
  const tracker = options.tracker || createQueryTracker()

  const libretroProvider = new LibretroProvider({ db })
  const libretroMetadataList = await libretroProvider.identify(platform, files, tracker)

  const launchboxProvider = new LaunchboxProvider({ db })
  const launchboxMetadataList = await launchboxProvider.identify(
    platform,
    files.map((file, index) => ({
      ...file,
      name: libretroMetadataList[index] ? libretroMetadataList[index].name + path.parse(file.name).ext : file.name,
    })),
    tracker,
  )

  return files.map((file, index) => ({
    launchbox: launchboxMetadataList[index],
    libretro: libretroMetadataList[index],
  }))
}
