package telemetry

import (
	"os"
	"path/filepath"
	"testing"
	"time"
)

func TestInventoryLinuxPublicDMIOnly(t *testing.T) {
	root := t.TempDir() + "/"
	for key, value := range map[string]string{"board_name": "Board", "board_vendor": "Board Vendor", "bios_version": "v1", "sys_vendor": "Maker", "product_name": "System Product Name", "chassis_type": "10", "board_serial": "private", "product_uuid": "private"} {
		if err := os.WriteFile(root+key, []byte(value+"\n"), 0600); err != nil {
			t.Fatal(err)
		}
	}
	r := &Reader{}
	r.identifyLinux(root, false)
	if r.model != "" || r.manufacturer != "Maker" || r.chassis != "mobile" || r.board == nil || r.board.Product != "Board" || r.board.BIOS != "v1" {
		t.Fatal("incorrect DMI mapping")
	}
	for _, wsl := range []bool{true, false} {
		v := &Reader{container: "Docker"}
		v.identifyLinux(root, wsl)
		if v.board != nil || v.manufacturer != "" || v.chassis != "" || wsl && v.model != "WSL 2" {
			t.Fatal("parent hardware visible to guest")
		}
	}
}

func TestInventoryLinuxDiskCacheDoesNotFollowReusedID(t *testing.T) {
	root := t.TempDir()
	if err := os.WriteFile(filepath.Join(root, "size"), []byte("2097152\n"), 0600); err != nil {
		t.Fatal(err)
	}
	if err := os.Mkdir(filepath.Join(root, "device"), 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink("../../class/nvme", filepath.Join(root, "device", "subsystem")); err != nil {
		t.Fatal(err)
	}
	info := linuxDriveAt(root)
	if info.capacity != 1 || info.bus != "NVMe" {
		t.Fatal(info)
	}
	now := time.Unix(124, 0)
	cache := linuxDriveInventory{next: now.Add(time.Minute), expires: now.Add(20 * time.Second), readings: map[linuxDriveKey]linuxDriveInfo{{1, "nvme0n1", "model"}: info}}
	drives := []Drive{{ID: 1, Name: "nvme0n1", Model: "replacement"}}
	cache.apply(drives, now)
	if drives[0].Capacity != 0 {
		t.Fatal("hotplug leak")
	}
	drives[0].Model = "model"
	cache.apply(drives, now)
	if drives[0].Capacity != 1 || drives[0].Bus != "NVMe" {
		t.Fatal(drives)
	}
	later := []Drive{{ID: 1, Name: "nvme0n1", Model: "model"}}
	cache.apply(later, now.Add(25*time.Second))
	if later[0].Capacity != 0 {
		t.Fatal("expired data reused")
	}
}
