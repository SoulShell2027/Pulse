package dashboard

import (
	"net"
	"net/netip"
	"strings"
	"unsafe"

	"golang.org/x/sys/windows"
)

// Both IP Helper calls only read local tables. Windows ranks routes of the
// same prefix length by adding the interface metric to the route metric.
func localNetworkHints(_ []net.Interface) networkHints {
	hints := make(networkHints)
	metrics := make(map[int]uint32)
	const flags = windows.GAA_FLAG_SKIP_ANYCAST | windows.GAA_FLAG_SKIP_MULTICAST | windows.GAA_FLAG_SKIP_DNS_SERVER
	size := uint32(15 << 10)
	for attempt := 0; attempt < 3 && size > 0 && size <= 4<<20; attempt++ {
		buf := make([]byte, size)
		first := (*windows.IpAdapterAddresses)(unsafe.Pointer(&buf[0]))
		err := windows.GetAdaptersAddresses(windows.AF_INET, flags, 0, first, &size)
		if err == windows.ERROR_BUFFER_OVERFLOW {
			continue
		}
		if err == nil && size != 0 {
			for a := first; a != nil; a = a.Next {
				index := int(a.IfIndex)
				metrics[index] = a.Ipv4Metric
				// A user can rename a VPN or virtual switch to "Ethernet".
				if virtualAdapter(strings.ToLower(windows.UTF16PtrToString(a.Description))) {
					hints[index] = networkHint{excluded: true}
				}
			}
		}
		break
	}
	var table *windows.MibIpForwardTable2
	if windows.GetIpForwardTable2(windows.AF_INET, &table) == nil && table != nil {
		defer windows.FreeMibTable(unsafe.Pointer(table))
		addWindowsRoutes(hints, metrics, table.Rows())
	}
	return hints
}

func addWindowsRoutes(hints networkHints, metrics map[int]uint32, rows []windows.MibIpForwardRow2) {
	for _, row := range rows {
		if row.DestinationPrefix.PrefixLength != 0 || row.Loopback != 0 || row.ValidLifetime == 0 {
			continue
		}
		index := int(row.InterfaceIndex)
		var gateway netip.Addr
		if row.NextHop.Family == windows.AF_INET {
			gateway = netip.AddrFrom4((*windows.RawSockaddrInet4)(unsafe.Pointer(&row.NextHop)).Addr)
		}
		hints.addDefault(index, uint64(row.Metric)+uint64(metrics[index]), gateway)
	}
}
