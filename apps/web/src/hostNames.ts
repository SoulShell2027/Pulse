import type { Sys } from './model'

// Match complete identifiers. An SoC brand alone does not identify an enclosure.
export function macFamily(model = '') {
  const id = model.trim().replaceAll(' ', '')
  if (/^Macmini(?:\d+,\d+)?$|^Mac(?:14,(?:3|12)|16,1[01]|17,16|18,5)$/i.test(id)) return 'Mac mini'
  if (/^MacStudio(?:\d+,\d+)?$|^Mac(?:13,[12]|14,1[34]|15,14|16,9|17,1[45])$/i.test(id))
    return 'Mac Studio'
  if (/^MacBookAir(?:\d+,\d+)?$|^Mac(?:14,(?:2|15)|15,1[23]|16,1[23]|17,[34])$/i.test(id))
    return 'MacBook Air'
  if (
    /^MacBookPro(?:\d+,\d+)?$|^Mac(?:14,(?:[5679]|10)|15,(?:3|[6-9]|1[01])|16,[15678]|17,(?:2|[6-9]|1[0-3])|18,1)$/i.test(
      id,
    )
  )
    return 'MacBook Pro'
  if (/^MacBook(?:\d+,\d+)?$/i.test(id)) return 'MacBook'
}

// Format display names only. Platform and model identifiers stay intact in samples.
export function platformName(platform: Sys['platform']) {
  switch (platform) {
    case 'windows':
      return 'Windows'
    case 'darwin':
      return 'macOS'
    case 'linux':
      return 'Linux'
  }
}

export function systemLabel(host: Pick<Sys, 'platform' | 'architecture'>) {
  const arch = host.architecture
  const label = arch === 'amd64' ? 'x64' : arch === 'arm64' ? 'ARM64' : arch
  return [platformName(host.platform), label].filter(Boolean).join(' · ')
}

export function hostModel(host: Pick<Sys, 'platform' | 'model'>) {
  return (host.platform === 'darwin' && macFamily(host.model)) || host.model
}
