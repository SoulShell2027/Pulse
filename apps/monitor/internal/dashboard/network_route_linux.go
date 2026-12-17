package dashboard

import (
	"encoding/binary"
	"net"
	"net/netip"
	"os"
	"strconv"
	"strings"
)

func localNetworkHints(nics []net.Interface) networkHints {
	table, err := os.ReadFile("/proc/net/route")
	if err != nil {
		return nil
	}
	return linuxNetworkHints(nics, string(table))
}

func linuxNetworkHints(nics []net.Interface, table string) networkHints {
	indices := make(map[string]int, len(nics))
	for _, nic := range nics {
		indices[nic.Name] = nic.Index
	}
	hints := make(networkHints)
	for line := range strings.SplitSeq(table, "\n") {
		f := strings.Fields(line)
		// Iface Destination Gateway Flags RefCnt Use Metric Mask ...
		if len(f) < 8 || f[1] != "00000000" || f[7] != "00000000" {
			continue
		}
		index, known := indices[f[0]]
		flags, err := strconv.ParseUint(f[3], 16, 32)
		if !known || err != nil || flags&1 == 0 || flags&0x200 != 0 { // !RTF_UP or RTF_REJECT
			continue
		}
		metric, err := strconv.ParseUint(f[6], 10, 32)
		gateway, gwErr := strconv.ParseUint(f[2], 16, 32)
		if err != nil || gwErr != nil {
			continue
		}
		var addr [4]byte
		binary.NativeEndian.PutUint32(addr[:], uint32(gateway))
		hints.addDefault(index, metric, netip.AddrFrom4(addr))
	}
	return hints
}
