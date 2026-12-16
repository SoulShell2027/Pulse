package telemetry

import (
	"strings"
	"testing"
)

func TestInventoryRejectsPlaceholdersAndIdentifiers(t *testing.T) {
	for _, input := range []string{"", "-", " System Product Name ", "To Be Filled By O.E.M.", "DEFAULT STRING", "Base Board Manufacturer", "N/A", "unknown", "abc\x00def", "host@domain", "c:\\windows", strings.Repeat("x", 129), "UUID: abcde", "10db9086-abd0-4010-a951-f51fd5ce0c3e", "Serial Number: 9", "SerialNumber", "S/N 01"} {
		if got := inventoryLabel(input); got != "" {
			t.Errorf("invalid inventory field accepted: %q", got)
		}
	}
	for _, input := range []string{"Mac16,10", "ROG STRIX Z790-A GAMING WIFI S", "ASUSTeK COMPUTER INC.", "ThinkPad X1", "Supermicro"} {
		if got := inventoryLabel("  " + input + " "); got != input {
			t.Errorf("unexpected label %q", got)
		}
	}
}

func TestInventoryCapacityUsesGiBAndRejectsSentinels(t *testing.T) {
	if capacityGiB("2147483648", 1) != 2 || capacityGiB("2097152", 512) != 1 || capacityGiB("536870912", 1) != 0.5 {
		t.Fatal("wrong unit conversion")
	}
	for _, n := range []string{"", "0", "-100", "1.2", "18446744073709551615", "invalid"} {
		if capacityGiB(n, 512) != 0 {
			t.Errorf("invalid capacity accepted: %s", n)
		}
	}
}

func TestInventoryLegacyFieldsSurviveRemoteProjection(t *testing.T) {
	for _, sys := range []System{
		{Platform: "darwin", Model: "Mac16,10", UnifiedMemory: true},
		{Platform: "linux", Model: "Workstation", Chassis: "desktop", Board: &BoardInfo{Product: "local only"}},
		{Platform: "linux", Model: "Server", Chassis: "server"},
		{Platform: "windows", Board: &BoardInfo{Product: "existing"}},
	} {
		shared := sys.Shared()
		if shared.Model != sys.Model || shared.Chassis != sys.Chassis || shared.UnifiedMemory != sys.UnifiedMemory {
			t.Fatal("removed existing fields")
		}
		if sys.Platform == "windows" && shared.Board != sys.Board || sys.Platform == "linux" && shared.Board != nil {
			t.Fatal("wrong board visibility")
		}
	}
	if (System{Platform: "linux", Chassis: "mobile"}).Shared().Chassis != "" {
		t.Fatal("new chassis class is local only")
	}
}

func TestInventoryAppleMediaMatchesWholeDeviceOnly(t *testing.T) {
	text := `+-o disk zero  <class IOMedia, id 0x1>
  |   "Size" = 2147483648
  |   "Whole" = Yes
  |   "BSD Name" = "disk0"
  |   "Details" = {"Size" = 4096}
+-o partition  <class IOMedia, id 0x2>
      "BSD Name" = "disk0s1"
      "Size" = 512
      "Whole" = No
+-o other  <class IOMedia, id 0x3>
      "Whole" = Yes
      "BSD Name" = "disk1"
+-o different  <class WrongNode, id 0x4>
      "Size" = 8589934592
      "Whole" = Yes
      "BSD Name" = "disk2"
+-o disk three  <class IOMedia, id 0x5>
      "BSD Name" = "disk3"
      "Size" = 4294967296
      "Whole" = Yes`
	sizes := appleMediaSizes(text)
	if len(sizes) != 2 || sizes[0] != 2 || sizes[3] != 4 {
		t.Fatal(sizes)
	}
	if appleMediaSizes(text + "\n" + text)[0] != 0 {
		t.Fatal("ambiguous repeated nodes accepted")
	}
}
