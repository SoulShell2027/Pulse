//go:build windows

package dashboard

import "golang.org/x/sys/windows"

func joinBeacon(fd uintptr, local, group [4]byte) error {
	h := windows.Handle(fd)
	if err := windows.SetsockoptInt(h, windows.IPPROTO_IP, windows.IP_MULTICAST_TTL, 1); err != nil {
		return err
	}
	if err := windows.SetsockoptInet4Addr(h, windows.IPPROTO_IP, windows.IP_MULTICAST_IF, local); err != nil {
		return err
	}
	return windows.SetsockoptIPMreq(h, windows.IPPROTO_IP, windows.IP_ADD_MEMBERSHIP, &windows.IPMreq{Multiaddr: group, Interface: local})
}
