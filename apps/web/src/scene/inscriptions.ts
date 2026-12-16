// Fit the model on a small plate without uppercasing brand names or unknown devices.
export function gpuInscription(name: string) {
  const plain = name
    .replace(/[®™]|\((?:R|TM)\)/gi, '')
    .replace(/\s+/g, ' ')
    .trim()
  const code = plain.match(/\b(?:(?:RTX|Arc)(?: PRO)?|GTX|RX) \w*\d\w*(?: (?:Ti|SUPER|XT|XTX|D)\b)*/i)
  if (!code)
    return plain.replace(/\b(?:NVIDIA|GeForce|AMD|Radeon|Intel|Corporation)\b/gi, '').trim() || 'GPU'
  return code[0]
    .toUpperCase()
    .replace(/^ARC(?: PRO)?\b/, (prefix) => (prefix === 'ARC PRO' ? 'Arc Pro' : 'Arc'))
    .replace(/\bTI\b/, 'Ti')
}

export function chipInscription(apple: boolean, cpu: string) {
  if (!apple) return ['Pulse', 'C O M P U T E']
  const chip = cpu.match(/\b(M\d+)\b(?:\s+(Pro|Max|Ultra)\b)?/i)
  const tier = chip?.[2]
  return [
    chip?.[1].toUpperCase() ?? 'Apple',
    tier ? tier[0].toUpperCase() + tier.slice(1).toLowerCase() : 'S I L I C O N',
  ]
}
