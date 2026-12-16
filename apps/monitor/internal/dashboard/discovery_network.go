package dashboard

import (
	"context"
	"errors"
	"maps"
	"net"
	"net/netip"
	"os"
	"sync"
	"time"
)

type beaconSocket interface {
	ReadFromUDPAddrPort([]byte) (int, netip.AddrPort, error)
	WriteToUDPAddrPort([]byte, netip.AddrPort) (int, error)
	SetDeadline(time.Time) error
	Close() error
}

// Bind and join explicitly by the approved IPv4 address, even on a NIC
// with multiple IPs. Never fall back to the system default multicast route.
func openBeacon(ip netip.Addr) (beaconSocket, error) {
	c, err := net.ListenUDP("udp4", net.UDPAddrFromAddrPort(beaconGroup))
	if err != nil {
		return nil, err
	}
	raw, err := c.SyscallConn()
	if err == nil {
		var setup error
		err = raw.Control(func(fd uintptr) { setup = joinBeacon(fd, ip.As4(), beaconGroup.Addr().As4()) })
		if err == nil {
			err = setup
		}
	}
	if err != nil {
		c.Close()
		return nil, err
	}
	return c, nil
}

// StartDiscovery is called once, only after an explicit -discover and
// successful TCP bind. The caller must also stop it on HTTP serve errors.
func (m *Monitor) StartDiscovery(parent context.Context, bound netip.AddrPort) func() {
	d := &m.devices.discovery
	p := m.devices.config.prefix
	ip := bound.Addr().Unmap()
	if m.devices.invalid || m.devices.config.path == "" || !p.IsValid() || !p.Addr().Is4() ||
		!p.Addr().IsPrivate() || p.Bits() < 16 || !ip.Is4() || bound.Port() == 0 ||
		(!ip.IsUnspecified() && !p.Contains(ip)) {
		d.setStatus("no_lan")
		return func() { d.setStatus("") }
	}
	ctx, cancel := context.WithCancel(parent)
	d.setStatus("starting")
	done := make(chan struct{})
	go func() {
		defer close(done)
		d.run(ctx, bound.Port(), func() (lanScope, error) { return activeLAN(p, ip) }, openBeacon)
	}()
	return func() { cancel(); <-done }
}

// Recheck authorization before each send, including on DHCP and link changes.
// No incoming packet can trigger a reply or an early announcement.
func (d *deviceDiscovery) run(ctx context.Context, port uint16, scope func() (lanScope, error), open func(netip.Addr) (beaconSocket, error)) {
	var current lanScope
	var conn beaconSocket
	var release func()
	reset := func(status string) {
		if conn != nil {
			release()
			conn = nil
		}
		d.setStatus(status)
	}
	defer reset("")
	payload := beacon(port)
	// One full UDP datagram buffer also avoids WSAEMSGSIZE when rejecting
	// oversized packets, which must not interrupt the discovery session.
	buffer := make([]byte, 65536)
	for ctx.Err() == nil {
		next := time.Now().Add(beaconEvery)
		link, err := scope()
		if ctx.Err() != nil {
			return
		}
		switch {
		case err != nil:
			reset("unavailable")
		case !link.subnet.IsValid():
			reset("no_lan")
		default:
			if conn != nil && (link.lanLink != current.lanLink || !maps.Equal(link.self, current.self)) {
				reset("starting")
			}
			if conn == nil {
				current = link
				socket, err := open(link.subnet.Addr())
				if err != nil {
					d.setStatus("unavailable")
					break
				}
				conn = socket
				closeSocket := sync.OnceFunc(func() { socket.Close() })
				stop := context.AfterFunc(ctx, closeSocket)
				release = func() { stop(); closeSocket() }
			}
			if ctx.Err() != nil {
				return
			}
			if err = d.exchange(ctx, conn, current, next, payload, buffer); err != nil {
				reset("unavailable")
			}
		}
		if delay := time.Until(next); delay > 0 {
			select {
			case <-ctx.Done():
				return
			case <-time.After(delay):
			}
		}
	}
}

func (d *deviceDiscovery) exchange(ctx context.Context, c beaconSocket, scope lanScope, until time.Time, payload, buffer []byte) error {
	if err := c.SetDeadline(until); err != nil {
		return err
	}
	if _, err := c.WriteToUDPAddrPort(payload, beaconGroup); err != nil {
		return err
	}
	d.setStatus("listening")
	// Cap per-interval work as well as retained addresses under noisy traffic.
	for range 512 {
		if ctx.Err() != nil || !time.Now().Before(until) {
			break
		}
		n, src, err := c.ReadFromUDPAddrPort(buffer)
		if errors.Is(err, os.ErrDeadlineExceeded) {
			break
		}
		if err != nil {
			return err
		}
		if addr, ok := scope.accept(src, buffer[:n]); ok {
			d.record(addr, time.Now().UnixMilli())
		}
	}
	return nil
}
