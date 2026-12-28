package me.fere.rookscore;

import java.nio.charset.StandardCharsets;
import java.util.Set;
import org.json.JSONException;
import org.json.JSONObject;

record Envelope(int run, Action action) {
    interface Action {}
    enum Command implements Action { HELLO, STOP, SCAN, TESTED }
    record Connect(int slot) implements Action {}
    record Export(int id, String ext, String contents) implements Action {
        String filename() { return "RookScore-" + id + "." + ext; }
    }

    static Envelope read(String raw) {
        if (raw == null || raw.length() > RookWire.limit * 3 + 512) return null;
        try {
            JSONObject obj = new JSONObject(raw);
            if (!RookWire.protocolID.equals(obj.opt("v")) ||
                !(obj.opt("run") instanceof Integer run) || run < 0 ||
                !(obj.opt("op") instanceof String op)) return null;
            Action command = switch (op) {
                case "hello" -> run == 0 && obj.length() == 3 ? Command.HELLO : null;
                case "tested" -> run == 0 && obj.length() == 3 ? Command.TESTED : null;
                case "stop" -> obj.length() == 3 ? Command.STOP : null;
                case "scan" -> obj.length() == 3 ? Command.SCAN : null;
                case "connect" -> obj.length() == 4 && obj.opt("slot") instanceof Integer slot &&
                    slot >= 0 && slot < 32 ? new Connect(slot) : null;
                case "save" -> obj.length() == 6 &&
                    obj.opt("reference") instanceof Integer ref && ref >= 0 &&
                    obj.opt("ext") instanceof String ext && Set.of("pgn", "rook", "csv").contains(ext) &&
                    obj.opt("contents") instanceof String text && !text.isEmpty() &&
                    text.getBytes(StandardCharsets.UTF_8).length <= RookWire.limit ? new Export(ref, ext, text) : null;
                default -> null;
            };
            return command == null ? null : new Envelope(run, command);
        } catch (JSONException invalid) {
            return null;
        }
    }

    static boolean check() {
        String prefix = "{\"v\":\"rook/1\",\"run\":1,\"op\":\"connect\",\"slot\":";
        if (!new Envelope(1, new Connect(31)).equals(read(prefix + "31}"))) return false;
        for (String v : new String[]{"32", "-1", "true", "1.5", "null", "\"2\"", "0,\"alias\":9"}) {
            if (read(prefix + v + "}") != null) return false;
        }
        return read("{\"v\":\"rook/2\",\"run\":1,\"op\":\"scan\"}") == null &&
            read("{\"v\":\"rook/1\",\"run\":1,\"op\":\"save\",\"ext\":\"txt\",\"reference\":1,\"contents\":\"no\"}") == null;
    }
}
