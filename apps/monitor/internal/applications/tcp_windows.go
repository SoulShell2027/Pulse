package applications

import (
	"encoding/binary"
	"net/netip"
	"strconv"
	"syscall"
	"unsafe"

	"golang.org/x/sys/windows"
)

var getExtendedTCPTable = windows.NewLazySystemDLL("iphlpapi.dll").NewProc("GetExtendedTcpTable")

func tcpTable(ipv6 bool) ([]endpoint, error) {
	const ownerPIDListener = 3 // TCP_TABLE_OWNER_PID_LISTENER
	family := windows.AF_INET
	if ipv6 {
		family = windows.AF_INET6
	}
	if err := getExtendedTCPTable.Find(); err != nil {
		return nil, err
	}
	// The listener count can change between the size and data calls.
	size := uint32(16 * 1024)
	for attempts := 0; attempts < 5 && size >= 4 && size <= 16<<20; attempts++ {
		buf := make([]byte, size)
		code, _, _ := getExtendedTCPTable.Call(uintptr(unsafe.Pointer(&buf[0])), uintptr(unsafe.Pointer(&size)), 0, uintptr(family), ownerPIDListener, 0)
		if syscall.Errno(code) == windows.ERROR_INSUFFICIENT_BUFFER {
			continue
		}
		if code != 0 {
			return nil, syscall.Errno(code)
		}
		if int(size) > len(buf) {
			return nil, windows.ERROR_INVALID_DATA
		}
		return parseTCP(buf[:size], ipv6)
	}
	return nil, windows.ERROR_INSUFFICIENT_BUFFER
}

// MIB_TCPROW_OWNER_PID and MIB_TCP6ROW_OWNER_PID have DWORD alignment.
// Addresses, local ports and IPv6 scope IDs are in network order. The row
// count, state and PID are native DWORDs. No remote endpoint fields are read.
func parseTCP(buf []byte, ipv6 bool) ([]endpoint, error) {
	const listen = 2 // MIB_TCP_STATE_LISTEN
	stride, state, port := 24, 0, 8
	if ipv6 {
		stride, state, port = 56, 48, 20
	}
	if len(buf) < 4 {
		return nil, windows.ERROR_INVALID_DATA
	}
	count := int(binary.LittleEndian.Uint32(buf))
	buf = buf[4:]
	if count > len(buf)/stride {
		return nil, windows.ERROR_INVALID_DATA
	}
	rows := make([]endpoint, 0, count)
	for i := range count {
		row := buf[i*stride:][:stride]
		if binary.LittleEndian.Uint32(row[state:]) != listen {
			continue
		}
		var addr netip.Addr
		if ipv6 {
			addr = netip.AddrFrom16([16]byte(row[:16])).Unmap()
			zone := binary.BigEndian.Uint32(row[16:])
			if zone != 0 && addr.Is6() && !addr.IsUnspecified() && !addr.IsLoopback() {
				addr = addr.WithZone(strconv.FormatUint(uint64(zone), 10))
			}
		} else {
			addr = netip.AddrFrom4([4]byte(row[4:8]))
		}
		rows = append(rows, endpoint{
			addr: addr,
			port: binary.BigEndian.Uint16(row[port:]),
			pid:  int(binary.LittleEndian.Uint32(row[stride-4:])),
		})
	}
	return rows, nil
}

type binding struct {
	name  string
	index uint32
}
type adapterMap map[netip.Addr]binding

func (m adapterMap) add(addr netip.Addr, b binding) {
	addr = addr.Unmap()
	if other, ok := m[addr]; ok && other != b {
		m[addr] = binding{} // Ambiguous without a zone.
	} else {
		m[addr] = b
	}
	if addr.Is6() && b.index != 0 {
		m[addr.WithZone(strconv.FormatUint(uint64(b.index), 10))] = b
	}
}

func (m adapterMap) lookup(addr netip.Addr) (string, netip.Addr) {
	b := m[addr]
	if addr.IsUnspecified() {
		return "", addr
	}
	if addr.Is6() && addr.IsLinkLocalUnicast() && addr.Zone() == "" && b.index != 0 {
		addr = addr.WithZone(strconv.FormatUint(uint64(b.index), 10))
	}
	if addr.Is4() && addr.IsLoopback() && b.name == "" {
		b = m[netip.AddrFrom4([4]byte{127, 0, 0, 1})]
	}
	return b.name, addr
}

func localAdapters() (adapterMap, error) {
	const flags = windows.GAA_FLAG_SKIP_ANYCAST | windows.GAA_FLAG_SKIP_MULTICAST | windows.GAA_FLAG_SKIP_DNS_SERVER
	size := uint32(15000)
	for attempt := 0; attempt < 5 && size > 0 && size <= 16<<20; attempt++ {
		buf := make([]byte, size)
		head := (*windows.IpAdapterAddresses)(unsafe.Pointer(&buf[0]))
		err := windows.GetAdaptersAddresses(windows.AF_UNSPEC, flags, 0, head, &size)
		if err == windows.ERROR_BUFFER_OVERFLOW {
			continue
		}
		if err != nil || size == 0 {
			return nil, err
		}
		adapters := adapterMap{}
		for a := head; a != nil; a = a.Next {
			if a.FriendlyName == nil {
				continue
			}
			name := windows.UTF16PtrToString(a.FriendlyName)
			for u := a.FirstUnicastAddress; u != nil; u = u.Next {
				if u.Address.Sockaddr == nil {
					continue
				}
				addr, ok := netip.AddrFromSlice(u.Address.IP())
				if !ok {
					continue
				}
				index := a.IfIndex
				if addr.Is6() && a.Ipv6IfIndex != 0 {
					index = a.Ipv6IfIndex
				}
				adapters.add(addr, binding{name, index})
			}
		}
		return adapters, nil
	}
	return nil, windows.ERROR_BUFFER_OVERFLOW
}
