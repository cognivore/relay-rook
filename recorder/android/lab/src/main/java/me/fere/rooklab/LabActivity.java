package me.fere.rooklab;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.Activity;
import android.bluetooth.BluetoothAdapter;
import android.bluetooth.BluetoothDevice;
import android.bluetooth.BluetoothGatt;
import android.bluetooth.BluetoothGattCharacteristic;
import android.bluetooth.BluetoothGattDescriptor;
import android.bluetooth.BluetoothGattServer;
import android.bluetooth.BluetoothGattServerCallback;
import android.bluetooth.BluetoothGattService;
import android.bluetooth.BluetoothManager;
import android.bluetooth.BluetoothProfile;
import android.bluetooth.BluetoothStatusCodes;
import android.bluetooth.le.AdvertiseCallback;
import android.bluetooth.le.AdvertiseData;
import android.bluetooth.le.AdvertiseSettings;
import android.bluetooth.le.BluetoothLeAdvertiser;
import android.content.pm.PackageManager;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.util.Base64;
import android.util.Log;
import android.view.Gravity;
import android.widget.TextView;
import java.util.Arrays;
import java.util.List;
import java.util.UUID;

// This independent fixture uses only Android emulator radios and synthetic placements.
@SuppressLint("MissingPermission")
public final class LabActivity extends Activity {
    private static final String NAME = "ChessnutProLab";
    private static final String TAG = "RookLab";
    private static final String START = "ASJYIzGFRERERAAAAAAAAAAAAAAAAAAAAAB3d3d3psmbagAA";
    private static final String E4 = "ASJYIzGFRERERAAAAAAAAAAAAHAAAAAAAAB3B3d3psmbagAA";
    private static final String E5 = "ASJYIzGFRARERAAAAAAAQAAAAHAAAAAAAAB3B3d3psmbagAA";
    private static final String EARLY = "ASJYIzGFRARERAAAAAAAQAAAAHAAAAAACQB3B3d3psCbagAA";
    private static final String REPLY = "ASJYAzGARAJERAAAUAAAQAAAAHAAAAAAAAB3B3d3psCbagAA";
    private static final String N3 = "ASJYIzGFRARERAAAAAAAQAAAAHAAAAAKAAB3B3d3BsmbagAA";
    private static final String N6 = "ASJYIzGARARERAAAUAAAQAAAAHAAAAAKAAB3B3d3BsmbagAA";
    private static final String CN3 = "ASJYIzGFREQERAAAAAAAAEAAAHAAAAAAoAB3B3d3psmbYAAA";
    private static final List<List<String>> GAMES = List.of(
        List.of(START, E4, E5, EARLY, EARLY,
            "ASJYIzGARARERAAAUAAAQAAAAHAAAAAACQB3B3d3psCbagAA",
            "ASJYIzGARAlERAAAUAAAQAAAAHAAAAAAAAB3B3d3psCbagAA",
            REPLY, REPLY, "ASJYAzGARABERAAAUAAAQAwAACAAAAAAAAB3B3d3pgCbagAA"),
        List.of(START,
            "ASJYIzGFRERERAAAAAAAAAAAAAAAAAAAAAB3d3d3psmbCgAA",
            "ASJYIzGFRERERAAAAAAAAAAAAHAAAAAAAAB3B3d3psmbCgAA",
            "ASJYIzEIRARERAAAAAAAQAAAAHAAAAAAAAB3B3d3psmbCgAA",
            "ASJYIzGFRARERAAAAAAAQAAAAHAAAAAKAAB3B3d3BsmbCgAA",
            "ASJYIzGARARERAAAAAAAQAAAAHAAAAAKAAB3B3d3BsmbagAA",
            N6, N6, "ASJYAzGARARERAAAUAAAQAwAACAAAAAKAAB3B3d3BgmbagAA"),
        List.of(START, E4, E5, N3, N6, E4,
            "ASJYIzGFREQERAAAAAAAAAAAAHAAAAAAAAB3B3d3psmbagAA",
            "ASJYIzGFREQERAAAAAAAAEAAAHAAAAAAAAB3B3d3psmbagAA",
            CN3, CN3, "ASJYAzGFREQERAAAAAAAAEwAACAAAAAAoAB3B3d3pgmbYAAA")
    );

    // 1. c4 Nc6 2. Qa4 e5 3. Qa6, then the link goes away.
    // ...bxa6 d3 Qg5 g3 are unseen. The a6 pawn is already in the air
    // on reconnect. Several orders fit even after ...a5 h4 Qxc1#.
    private static final List<List<String>> GAP = List.of(
        List.of(START,
            "ASJYIzGFRERERAAAAAAAAAAAAABwAAAAAAB3dwd3psmbagAA",
            "ASJYIzGARERERAAAUAAAAAAAAABwAAAAAAB3dwd3psmbagAA",
            "ASJYIzGARERERAAAUAAAAAAAAABwsAAAAAB3dwd3psmQagAA",
            "ASJYIzGARARERAAAUAAAQAAAAABwsAAAAAB3dwd3psmQagAA",
            "ASJYIzGARARERAAAULAAQAAAAABwAAAAAAB3dwd3psmQagAA"),
        List.of("ASJYIzCARAREQAAAUAAQQAAAAABwAHAABwAHdwB3psmQagAA",
            "ASJYIzCARAREQAAAUAAQQAAAAABwAHAABwAHdwB3psmQagAA",
            "ASJYIzCARAREQAAAUAAQQABAAABwAHAABwAHdwB3psmQagAA",
            "ASJYIzCARAREQAAAUAAQQABAAABwAHAABwAAdwB3psmQagAA",
            "ASJYIzCARAREQAAAUAAQQABABwBwAHAABwAAdwB3psmQagAA",
            "ASJYIzCARAREQAAAUAAQQABABwBwAHAABwAAdwB3pskAagAA",
            "ASJYIzCARAREQAAAUAAAQABABwBwAHAABwAAdwB3pskAagAA",
            "ASJYIzCARAREQAAAUAAAQABABwBwAHAABwAAdwB3pskQagAA",
            "ASJYIzCARAREQAAAUAAAQABABwBwAHAABwAAdwB3pskQagAA",
            "ASJYAzCARAREQAAAUAAAIABABwB8AHAABwAAdwB3pgkQagAA")
    );
    // Same first score, with an unexplained pawn, then a slow drag past
    // e4 and a bishop crossing c4 twice. The knight lifts as White returns
    // to c4. The last capture arrives in a burst after a half-second stall.
    private static final String E3 = "ASJYIzGFRERERAAAAAAAAAAAAAAAAABwAAB3B3d3psmbagAA";
    private static final List<String> MOTION = List.of(
        START, "ASJYIzGFRERERAAAAAAAAABwAAAAAAAAAAB3d3cHpsmbagAA",
        START, E3, E3, E4, "ASJYIzGFRERERAAAAAAAcAAAAAAAAAAAAAB3B3d3psmbagAA",
        E4, E5, "ASJYIzGFRARERAAAAAAAQAAAAHAAAAAAAAB3l3d3psCbagAA",
        EARLY, "ASJYIzGFRARERAAAAAAAQAAAAHCQAAAAAAB3B3d3psCbagAA",
        "ASJYIzGFRARERAAAAAAAQAAJAHAAAAAAAAB3B3d3psCbagAA",
        "ASJYIzGARARERAAAAAAAQAAAAHCQAAAAAAB3B3d3psCbagAA",
        "ASJYIzGARARERAAAUAAAQAAAAHCQAAAAAAB3B3d3psCbagAA",
        "ASJYIzGARABERAAAUAAAQAAAAHCQAAAAAAB3B3d3psCbagAA",
        "ASJYIzGARABERAAAUAAAQAkAAHAAAAAAAAB3B3d3psCbagAA",
        "ASJYIzGARABERACQUAAAQAAAAHAAAAAAAAB3B3d3psCbagAA",
        "ASJYIzGARAlERAAAUAAAQAAAAHAAAAAAAAB3B3d3psCbagAA",
        REPLY, GAMES.get(0).get(9)
    );
    private enum Run { THREE, INTERRUPTED_HOLD, MID_GAME, MOTION }
    private Run run;
    private List<String> frames() {
        if (run == Run.MOTION && game == 0) return MOTION;
        return (run == Run.MID_GAME ? GAP : GAMES).get(game);
    }
    private final Handler main = new Handler(Looper.getMainLooper());
    private final BluetoothGattService board = service("61"), control = service("71");
    private final BluetoothGattCharacteristic positions = new BluetoothGattCharacteristic(uuid("62"),
        BluetoothGattCharacteristic.PROPERTY_NOTIFY, BluetoothGattCharacteristic.PERMISSION_READ);
    private final BluetoothGattCharacteristic start = new BluetoothGattCharacteristic(uuid("72"),
        BluetoothGattCharacteristic.PROPERTY_WRITE, BluetoothGattCharacteristic.PERMISSION_WRITE);
    private final BluetoothGattDescriptor cccd = new BluetoothGattDescriptor(
        UUID.fromString("00002902-0000-1000-8000-00805f9b34fb"),
        BluetoothGattDescriptor.PERMISSION_WRITE | BluetoothGattDescriptor.PERMISSION_READ);
    private boolean halt, subscribed, sending;
    private BluetoothManager manager;
    private BluetoothAdapter adapter;
    private BluetoothGattServer server;
    private BluetoothLeAdvertiser adverts;
    private BluetoothDevice peer;
    private TextView status;
    private String oldName;
    private int game, frame;
    private boolean resuming;
    private static UUID uuid(String end) {
        return UUID.fromString("1b7e82" + end + "-2877-41c3-b46e-cf057c562023");
    }
    private static BluetoothGattService service(String end) {
        return new BluetoothGattService(uuid(end), BluetoothGattService.SERVICE_TYPE_PRIMARY);
    }
    private void report(String text) {
        Log.i(TAG, text);
        status.setText(text);
    }
    private void fail(String reason) {
        report("Test stopped. " + reason);
        close();
    }

    @Override protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        status = new TextView(this);
        status.setTextSize(20);
        status.setGravity(Gravity.CENTER);
        setContentView(status);
        if (!"ranchu".equals(Build.HARDWARE) || !Build.PRODUCT.startsWith("sdk_gphone")) {
            fail("Start a dedicated Android emulator."); return;
        }
        if (checkSelfPermission(Manifest.permission.BLUETOOTH_ADVERTISE) != PackageManager.PERMISSION_GRANTED ||
            checkSelfPermission(Manifest.permission.BLUETOOTH_CONNECT) != PackageManager.PERMISSION_GRANTED) {
            fail("Install the fixture with emulator Bluetooth grants."); return;
        }
        run = getIntent().getBooleanExtra("gap", false) ? Run.MID_GAME :
            getIntent().getBooleanExtra("motion", false) ? Run.MOTION :
            getIntent().getBooleanExtra("interrupt", false) ? Run.INTERRUPTED_HOLD : Run.THREE;
        manager = getSystemService(BluetoothManager.class);
        adapter = manager.getAdapter();
        if (adapter == null || !adapter.isEnabled()) { fail("Enable the virtual Bluetooth radio."); return; }
        oldName = adapter.getName();
        if (!NAME.equals(oldName) && !adapter.setName(NAME)) { fail("The virtual board name is unavailable."); return; }
        server = manager.openGattServer(this, callbacks);
        positions.addDescriptor(cccd);
        board.addCharacteristic(positions);
        control.addCharacteristic(start);
        if (server == null || !server.addService(board)) { fail("Could not add the position service."); return; }
        report("Registering virtual board");
    }

    private void advertise() {
        adverts = adapter.getBluetoothLeAdvertiser();
        if (adverts == null || !NAME.equals(adapter.getName())) { fail("No named virtual advertiser."); return; }
        AdvertiseSettings options = new AdvertiseSettings.Builder()
            .setAdvertiseMode(AdvertiseSettings.ADVERTISE_MODE_LOW_LATENCY)
            .setConnectable(true).setTimeout(120000).build();
        adverts.startAdvertising(options, new AdvertiseData.Builder().setIncludeDeviceName(true).build(), announce);
    }
    private final AdvertiseCallback announce = new AdvertiseCallback() {
        @Override public void onStartSuccess(AdvertiseSettings settings) { if (!halt) report("Virtual board ready"); }
        @Override public void onStartFailure(int code) { if (!halt) fail("Advertising code " + code); }
    };

    private void push() {
        if (halt || !sending || peer == null) return;
        byte[] payload = Base64.decode(resuming ? REPLY : frames().get(frame), Base64.NO_WRAP);
        int result = server.notifyCharacteristicChanged(peer, positions, false, payload);
        if (result != BluetoothStatusCodes.SUCCESS) fail("Notification request code " + result);
    }
    private void completeFrame(int code) {
        if (halt || !sending || peer == null) return;
        if (code != BluetoothGatt.GATT_SUCCESS) { fail("Delivery status " + code); return; }
        if (resuming) {
            sending = false;
            report("Fresh six-ply position sent to returning client.");
        } else if (++frame < frames().size()) {
            int wait = 30;
            if (run == Run.MOTION && game == 0) {
                if (frame == 2) {
                    report("Holding an unexplained position.");
                    wait = 5700;
                } else if (frame == 16) wait = 500;
                else if (frame > 16) wait = 5;
                else if (frame >= 3 && frame <= 8) wait = 140;
            }
            main.postDelayed(this::push, wait);
        } else {
            if (run == Run.MID_GAME) {
                sending = false;
                report(game == 0 ? "First five moves sent. Waiting for a new reporting request." :
                    "Resumed game sent. Holding the Black win without packets.");
                return;
            }
            report("Game " + (game + 1) + " sent. Holding the result without packets.");
            if (run == Run.INTERRUPTED_HOLD) {
                sending = false;
            } else if (++game < GAMES.size()) {
                frame = 0;
                main.postDelayed(this::push, 3600);
            } else {
                sending = false;
                report("Sent all " + (run == Run.MOTION ? MOTION.size() + 20 : 30) + " notifications. Leave the link open to sign.");
            }
        }
    }

    private final BluetoothGattServerCallback callbacks = new BluetoothGattServerCallback() {
        @Override public void onServiceAdded(int result, BluetoothGattService service) {
            main.post(() -> {
                if (halt) return;
                if (result != BluetoothGatt.GATT_SUCCESS) { fail("Service status " + result); return; }
                if (service.getUuid().equals(board.getUuid())) {
                    if (!server.addService(control)) fail("Could not add the command service.");
                } else main.postDelayed(LabActivity.this::advertise, 500);
            });
        }

        @Override public void onConnectionStateChange(BluetoothDevice device, int status, int state) {
            main.post(() -> {
                if (halt) return;
                if (state == BluetoothProfile.STATE_CONNECTED && peer == null) {
                    peer = device;
                    report("Virtual link established");
                } else if (state == BluetoothProfile.STATE_DISCONNECTED && device.equals(peer)) {
                    if ((run == Run.INTERRUPTED_HOLD || run == Run.MID_GAME && game == 0)
                            && frame == frames().size()) {
                        peer = null;
                        subscribed = false;
                        report("Ready for the same client to return.");
                        return;
                    }
                    report("Virtual link closed");
                    close();
                }
            });
        }

        @Override public void onDescriptorWriteRequest(BluetoothDevice device, int id, BluetoothGattDescriptor descriptor,
                boolean prepare, boolean reply, int offset, byte[] bytes) {
            boolean valid = !prepare && offset == 0 && descriptor.getUuid().equals(cccd.getUuid()) &&
                Arrays.equals(bytes, BluetoothGattDescriptor.ENABLE_NOTIFICATION_VALUE);
            main.post(() -> {
                if (halt) return;
                boolean accepted = valid && device.equals(peer);
                if (reply) server.sendResponse(device, id, accepted ? BluetoothGatt.GATT_SUCCESS :
                    BluetoothGatt.GATT_REQUEST_NOT_SUPPORTED, offset, new byte[0]);
                if (!accepted) { fail("Expected a single notification subscription."); return; }
                subscribed = true;
                report("Position subscription accepted");
            });
        }

        @Override public void onCharacteristicWriteRequest(BluetoothDevice device, int id, BluetoothGattCharacteristic field,
                boolean prepare, boolean reply, int offset, byte[] bytes) {
            boolean valid = !prepare && offset == 0 && field.getUuid().equals(start.getUuid()) &&
                Arrays.equals(bytes, new byte[]{0x21, 0x01, 0x00});
            main.post(() -> {
                if (halt) return;
                boolean accepted = valid && subscribed && !sending && device.equals(peer);
                if (reply) server.sendResponse(device, id, accepted ? BluetoothGatt.GATT_SUCCESS :
                    BluetoothGatt.GATT_REQUEST_NOT_SUPPORTED, offset, new byte[0]);
                if (!accepted) { fail("Unexpected command or missing subscription."); return; }
                // The OS may retain the radio link when the client closes
                // its GATT handle. Require a fresh reporting command either way.
                if (run == Run.MID_GAME && game == 0 && frame == frames().size()) {
                    game = 1;
                    frame = 0;
                }
                resuming = run == Run.INTERRUPTED_HOLD && frame == frames().size();
                if (!resuming && (game >= GAMES.size() || frame >= frames().size())) {
                    fail("No further frames until a new fixture is started."); return;
                }
                sending = true;
                report("Position reporting enabled");
                main.postDelayed(LabActivity.this::push, 300);
            });
        }
        @Override public void onNotificationSent(BluetoothDevice device, int code) {
            main.post(() -> { if (device.equals(peer)) completeFrame(code); });
        }
    };

    private void close() {
        if (halt) return;
        halt = true;
        main.removeCallbacksAndMessages(null);
        if (adverts != null) adverts.stopAdvertising(announce);
        if (server != null) server.close();
        if (oldName != null && !NAME.equals(oldName) && NAME.equals(adapter.getName()) && !adapter.setName(oldName))
            Log.w(TAG, "Could not restore the previous virtual board name.");
        peer = null;
    }

    @Override protected void onStop() { close(); super.onStop(); }
}
