import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

const windows = process.platform === 'win32'
const ps = readFileSync(new URL('../deploy/Pulse-Service.ps1', import.meta.url), 'utf8')

test('Service command migration keeps the account, firewall and original rollback path independent', () => {
  assert.match(ps, /elseif\(\$changeCommand\)\{\s+\$change=Invoke-CimMethod .*@\{PathName=\$bin\}/)
  assert.match(ps, /if\(!\$NoFirewallRule -and \$LanCIDR -and \(\$created -or \$changeNetwork\)/)
  assert.match(ps, /\$release=Get-PulseFiles \$PSScriptRoot[\s\S]*\$LanCIDR=Get-PulseNetwork/)
  assert.match(ps, /\.Arguments='-recommended-lan'/)
  assert.match(ps, /\.RedirectStandardOutput=\$true/)
  assert.doesNotMatch(ps, /Get-NetIPAddress|Get-NetAdapter/)
  assert.match(ps, /if\(\$configured\)\{\s+\$restore=Invoke-CimMethod .*@\{PathName=\$old.PathName\}/)
})

test('Windows upgrades only recognize installer-owned LAN flags', { skip: !windows }, () => {
  // Only evaluate the argument calculation. Never source the privileged script.
  const reader = ps.indexOf('function Read-PulseRecommendation')
  const probe = ps.indexOf('function Get-PulseNetwork')
  const begin = ps.indexOf('$setPort=')
  const end = ps.indexOf('Confirm-PulseFiles $destination $current', begin)
  assert.ok(reader > 0 && probe > reader && begin > probe && end > begin)
  const script = String.raw`
    $ErrorActionPreference='Stop'
    $exe='C:\Program Files\PulseMonitor\Pulse.exe'
    $base='"'+$exe+'" -service'
    $lan=$base+' -listen 0.0.0.0:12345 -allow 10.20.30.0/27'
    $local=$base+' -listen 127.0.0.1:23456'
    $auto=$base+' -listen 0.0.0.0:9610 -network-ui'
    $lf=[char]10
    $cr=[char]13
    $sample='192.168.5.0/24'+$lf
    ${ps.slice(reader, probe)}
    function Get-PulseNetwork {return Read-PulseRecommendation $sample 0}
    function Get-TestOptions([string]$previous='', [int]$Port=9610, [string]$LanCIDR=''){
      $old=if($previous){[pscustomobject]@{PathName=$previous}}else{$null}
      ${ps.slice(begin, end)}
      return "$bin|$changeCommand|$changeNetwork"
    }
    if((Get-TestOptions) -cne "$base -listen 0.0.0.0:9610 -allow 192.168.5.0/24 -network-ui|False|False"){throw 'fresh'}
    $sample='10.12.3.12/30'+$cr+$lf
    if((Get-TestOptions) -cne "$base -listen 0.0.0.0:9610 -allow 10.12.3.12/30 -network-ui|False|False"){throw 'narrow'}
    $sample=[string]$lf
    if((Get-TestOptions) -cne "$auto|False|False"){throw 'offline install'}
    foreach($sample in @('', '10.0.0.0/24', "10.0.0.8/24$lf", "10.0.0.0/20$lf", "10.0.0.0/31$lf", "10.1.0.0/24$lf$lf", "8.8.8.0/24$lf")){
      try { Get-TestOptions; } catch {continue}
      throw 'invalid automatic selection'
    }
    $failed=$false
    try { Read-PulseRecommendation $lf 1 } catch {$failed=$true}
    if(!$failed){throw 'accepted failed probe'}
    $sample='invalid: upgrades and explicit ranges must never invoke the network probe'
    if((Get-TestOptions $auto) -cne "$auto|False|False"){throw 'changed automatic service on upgrade'}
    if((Get-TestOptions $auto -Port 22112) -cne "$base -listen 0.0.0.0:22112 -network-ui|True|False"){throw 'automatic port change'}
    if((Get-TestOptions $auto -LanCIDR 10.20.30.0/27) -cne "$base -listen 0.0.0.0:9610 -allow 10.20.30.0/27 -network-ui|True|True"){throw 'grant after offline install'}
    if((Get-TestOptions -Port 12345 -LanCIDR 10.20.30.0/27) -cne "$lan -network-ui|False|False"){throw 'explicit'}
    if((Get-TestOptions $lan) -cne "$lan -network-ui|True|False"){throw 'legacy'}
    if((Get-TestOptions $lan -Port 23333 -LanCIDR 172.16.5.8/32) -cne "$base -listen 0.0.0.0:23333 -allow 172.16.5.8/32 -network-ui|True|True"){throw 'new LAN'}
    foreach($cmd in @($local, "$local -allow 10.1.2.0/24", "$lan -network-ui", "$lan -discover", "$lan -data custom")){
      if((Get-TestOptions $cmd) -cne "$cmd|False|False"){throw "mutated $cmd"}
    }
    foreach($invalid in @("$lan -allow 10.1.0.0/16", "$lan -listen 127.0.0.1:12345", "$base -listen 0.0.0.0:12345", "$base -listen 0.0.0.0:12345 -allow 0.0.0.0/0", "$auto -discover")){
      try { Get-TestOptions $invalid; } catch {continue}
      throw "accepted $invalid"
    }
    Write-Output 'ok'
  `
  checkPowerShell(script)
})

test('Windows installer reads UTF-8 health snapshots on GB2312 systems', { skip: !windows }, () => {
  const begin = ps.indexOf('function Wait-PulseHealthy')
  const end = ps.indexOf('function Install-PulsePawnIO', begin)
  assert.ok(begin > 0 && end > begin)
  // Exercise only the health check. Decode real UTF-8 bytes without opening a port.
  checkPowerShell(String.raw`
    $ErrorActionPreference='Stop'
    function New-Object($type) {
      if($type -ne 'Net.WebClient'){throw 'unexpected client'}
      $mock=[pscustomobject]@{Proxy=$null;Encoding=[Text.Encoding]::GetEncoding(936)}
      $mock | Add-Member ScriptMethod Dispose {}
      $mock | Add-Member ScriptMethod DownloadString {
        param($url)
        if($url.EndsWith('/api/health')){return '{"app":"pulse"}'}
        $json='{"persistent":true,"live":{"time":1,"sensor":"风扇组"}}'
        $script:decoded=$this.Encoding.GetString([Text.Encoding]::UTF8.GetBytes($json))
        return $script:decoded
      }
      return $mock
    }
    function Start-Sleep {throw 'health check rejected a valid snapshot'}
    ${ps.slice(begin, end)}
    Wait-PulseHealthy
    if(($decoded | ConvertFrom-Json).live.sensor -cne '风扇组'){throw 'corrupted sensor name'}
    Write-Output 'ok'
  `)
})

function checkPowerShell(script) {
  const result = spawnSync(
    'powershell.exe',
    [
      '-NoProfile',
      '-NonInteractive',
      '-EncodedCommand',
      Buffer.from(script, 'utf16le').toString('base64'),
    ],
    { windowsHide: true, encoding: 'utf8' },
  )
  assert.equal(result.status, 0, result.stderr)
  assert.equal(result.stdout.trim(), 'ok')
}

const sh = windows ? 'sh.exe' : '/bin/sh'
const skip = windows && spawnSync(sh, ['-c', 'command -v cmp >/dev/null']).status !== 0
for (const platform of ['Darwin', 'Linux']) {
  test(
    `${platform} user service preserves LAN grants on upgrades, leaving custom services intact`,
    { skip },
    (t) => {
      const dir = mkdtempSync(join(tmpdir(), 'pulse-service-test-'))
      t.after(() => rmSync(dir, { recursive: true, force: true }))
      copyFileSync(new URL('../deploy/unix/service.sh', import.meta.url), join(dir, 'service.sh'))
      writeFileSync(join(dir, 'pulse'), '#!/bin/sh\nexit 99\n', { mode: 0o700 })
      const mac = platform === 'Darwin'
      const file = join(
        dir,
        'home & test',
        mac
          ? 'Library/LaunchAgents/local.pulse.monitor.plist'
          : '.config/systemd/user/pulse-monitor.service',
      )
      const read = () => readFileSync(file, 'utf8')
      const install = (args = [], status = 0) => {
        const mock = `
        export HOME="$PWD/home & test"
        export XDG_CONFIG_HOME="$HOME/.config"
        id(){ echo 1000; }
        uname(){ echo ${platform}; }
        launchctl(){ :; }
        systemctl(){ :; }
        plutil(){ :; }
        . ./service.sh
      `
        const r = spawnSync(sh, ['-c', mock, './service.sh', 'install', ...args], {
          cwd: dir,
          encoding: 'utf8',
          windowsHide: true,
        })
        assert.equal(r.status, status, r.stderr)
      }
      install()
      const marker = mac ? '<string>-network-ui</string>' : ' -network-ui'
      const fresh = read()
      assert.ok(fresh.includes(mac ? '<string>-service</string>' + marker : '-service' + marker))
      assert.doesNotMatch(fresh, /-listen|-allow/)
      assert.equal(fresh.match(/-network-ui/g)?.length, 1)
      install()
      assert.equal(read(), fresh)
      // Never turn a bare old -service into a fresh, LAN-enabled install.
      const legacyLocal = fresh.replace(marker, '')
      writeFileSync(file, legacyLocal)
      install()
      assert.equal(read(), legacyLocal)
      install()
      assert.equal(read(), legacyLocal)
      const range = '192.168.10.64/26'
      install([range])
      const lan = read()
      assert.ok(lan.includes('0.0.0.0:9610') && lan.includes(range))
      assert.equal(lan.match(/-network-ui/g)?.length, 1)
      writeFileSync(file, lan.replace(marker, ''))
      install()
      assert.equal(read(), lan)
      install()
      assert.equal(read(), lan)
      install(['10.2.3.4/32'])
      assert.equal(read(), lan.replace(range, '10.2.3.4/32'))
      for (const invalid of ['10.2.3.4.24', '10.2.3.4/15', '0.0.0.0/0', '10.2.3.4/32\n-discover']) {
        install([invalid], 2)
      }
      const custom = lan.replace('-network-ui', '-discover')
      writeFileSync(file, custom)
      install([], 1)
      assert.equal(read(), custom)
    },
  )
}
