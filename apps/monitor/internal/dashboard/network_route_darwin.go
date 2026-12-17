package dashboard

import (
	"net"
	"net/netip"
	"syscall"
)

func localNetworkHints(_ []net.Interface) networkHints {
	table, err := syscall.RouteRIB(syscall.NET_RT_DUMP, 0)
	if err != nil {
		return nil
	}
	messages, err := syscall.ParseRoutingMessage(table)
	if err != nil {
		return nil
	}
	hints := make(networkHints)
	for _, msg := range messages {
		route, ok := msg.(*syscall.RouteMessage)
		// macOS retains interface-scoped routes for secondary interfaces.
		// Only the unscoped default represents the primary network.
		const skip = syscall.RTF_REJECT | syscall.RTF_BLACKHOLE | syscall.RTF_HOST | syscall.RTF_IFSCOPE
		if !ok || route.Header.Flags&syscall.RTF_UP == 0 || route.Header.Flags&skip != 0 {
			continue
		}
		addrs, err := syscall.ParseRoutingSockaddr(route)
		if err != nil || len(addrs) <= syscall.RTAX_NETMASK {
			continue
		}
		dst, ok := addrs[syscall.RTAX_DST].(*syscall.SockaddrInet4)
		if !ok || dst.Addr != [4]byte{} {
			continue
		}
		if mask, ok := addrs[syscall.RTAX_NETMASK].(*syscall.SockaddrInet4); ok && mask.Addr != [4]byte{} {
			continue
		}
		var gateway netip.Addr
		if gw, ok := addrs[syscall.RTAX_GATEWAY].(*syscall.SockaddrInet4); ok {
			gateway = netip.AddrFrom4(gw.Addr)
		}
		hints.addDefault(int(route.Header.Index), 0, gateway)
	}
	return hints
}
