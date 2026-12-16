package dashboard

import (
	"context"
	"encoding/json"
	"fmt"
	"net/netip"
	"os"
	"slices"
	"sync/atomic"
	"testing"
)

func TestDeviceListGrowth(t *testing.T) {
	// Exercise both the ninth addition and lists larger than the old 2 KiB
	// legacy file and 8 KiB request / managed file limits.
	for _, count := range []int{9, 128, 1024} {
		t.Run(fmt.Sprint(count), func(t *testing.T) {
			c := testConfig(t)
			addresses := make([]netip.AddrPort, count)
			targets := make([]deviceTarget, count)
			for i := range addresses {
				ip := netip.AddrFrom4([4]byte{192, 168, 234, byte(100 + i%128)})
				addresses[i] = netip.AddrPortFrom(ip, 9610+uint16(i/128))
				targets[i] = deviceTarget{Address: addresses[i], Alias: fmt.Sprintf("实验室渲染工作站第 %03d 号", i+1)}
			}
			legacy, err := json.Marshal(addresses[:count-1])
			if err != nil {
				t.Fatal(err)
			}
			if err := os.WriteFile(c.legacy, legacy, 0600); err != nil {
				t.Fatal(err)
			}
			h, d := testDashboard(c, func(_ context.Context, addr netip.AddrPort) deviceReport {
				return deviceReport{Address: addr.String(), Live: &briefHost{Time: 123}}
			})
			if d.invalid || len(d.targets) != count-1 {
				t.Fatalf("legacy import returned %d devices, want %d", len(d.targets), count-1)
			}
			save := func() deviceView {
				t.Helper()
				body, err := json.Marshal(targets)
				if err != nil {
					t.Fatal(err)
				}
				got := deviceRequest(t, h, putDevices(d.revision, string(body)), 200, "")
				if len(got.Devices) != len(targets) {
					t.Fatalf("saved %d devices, want %d", len(got.Devices), len(targets))
				}
				return got
			}
			if save().Devices[count-1].Live == nil {
				t.Fatal("new device was not verified")
			}
			h, d = testDashboard(c, func(_ context.Context, addr netip.AddrPort) deviceReport {
				return deviceReport{Address: addr.String()}
			})
			if !slices.Equal(d.targets, targets) {
				t.Fatal("restart lost device addresses, order or aliases")
			}
			view := deviceRequest(t, h, appRequest(localTestIP, localTestIP, "/api/devices"), 200, "")
			if len(view.Devices) != count || view.Devices[count-1].Live != nil {
				t.Fatal("offline device missing after restart or showing stale readings")
			}
			targets[count-1].Alias = "离线工作站"
			save()
			targets = slices.Delete(targets, 0, 1)
			save()
			if got, err := c.read(); err != nil || !slices.Equal(got, targets) {
				t.Fatalf("offline rename or removal did not persist: %v", err)
			}
		})
	}
}

func TestPeerPollResumesAfterSlowDevices(t *testing.T) {
	targets := make([]deviceTarget, peerConcurrency+1)
	for i := range targets {
		targets[i].Address = netip.AddrPortFrom(netip.MustParseAddr(testPeerIP), uint16(9610+i))
	}
	last := targets[peerConcurrency].Address
	previous := &briefHost{Time: 123}
	d := deviceList{targets: targets, cached: make([]deviceReport, len(targets))}
	d.cached[peerConcurrency] = deviceReport{Address: last.String(), Live: previous}
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	var calls atomic.Int32
	d.fetch = func(ctx context.Context, addr netip.AddrPort) deviceReport {
		if calls.Add(1) == peerConcurrency {
			cancel()
		}
		<-ctx.Done()
		return deviceReport{Address: addr.String()}
	}
	d.cached = d.reports(ctx, targets, nil)
	if calls.Load() != peerConcurrency || d.cached[peerConcurrency].Live != previous {
		t.Fatal("slow peers must not discard an unvisited device's last reading")
	}
	d.fetch = func(_ context.Context, addr netip.AddrPort) deviceReport {
		if addr == last {
			return deviceReport{Live: &briefHost{Time: 456}}
		}
		return deviceReport{}
	}
	if d.nextPoll != peerConcurrency {
		t.Fatal("next round must resume at the first unvisited device")
	}
	next := d.reports(t.Context(), targets, nil)
	if got := next[peerConcurrency]; got.Address != last.String() || got.Live == nil || got.Live.Time != 456 {
		t.Fatal("the next round did not refresh the pending device in place")
	}
}
