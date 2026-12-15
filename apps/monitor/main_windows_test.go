package main

import "testing"

func TestSensorPromptIsLocalOnly(t *testing.T) {
	const local = "127.0.0.1:9610"
	if !allowSensorPrompt(true, true, false, local, "") {
		t.Fatal("local opt-in was refused")
	}
	if allowSensorPrompt(false, true, false, local, "") ||
		allowSensorPrompt(true, false, false, local, "") ||
		allowSensorPrompt(true, true, true, local, "") ||
		allowSensorPrompt(true, true, false, local, "192.168.0.0/24") {
		t.Fatal("prompt permitted without a valid opt-in")
	}
	for _, bind := range []string{"0.0.0.0:9610", ":9610", "localhost:9610", "[::1]:9610", "192.168.0.21:9610", "127.0.0.1"} {
		if allowSensorPrompt(true, true, false, bind, "") {
			t.Errorf("prompt permitted for %q", bind)
		}
	}
}
