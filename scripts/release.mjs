// Only these forms may enter filenames, linker arguments and remote DMG commands.
export function numericVersion(version) {
  const match = /^(\d+\.\d+\.\d+)(?:-rc\.[1-9]\d*)?$/.exec(version)
  if (!match) throw Error('Expected a release or RC version')
  return match[1]
}

export function releaseName(version, edition) {
  numericVersion(version)
  if (!/^[\w-]+$/.test(edition)) throw Error('Invalid release edition')
  return version + '-' + edition
}
