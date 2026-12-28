package me.fere.rookscore;

import android.annotation.SuppressLint;
import android.bluetooth.BluetoothAdapter;
import android.bluetooth.BluetoothDevice;
import android.bluetooth.BluetoothGatt;
import android.bluetooth.BluetoothGattCallback;
import android.bluetooth.BluetoothGattCharacteristic;
import android.bluetooth.BluetoothGattDescriptor;
import android.bluetooth.BluetoothGattService;
import android.bluetooth.BluetoothManager;
import android.bluetooth.BluetoothProfile;
import android.bluetooth.BluetoothStatusCodes;
import android.bluetooth.le.BluetoothLeScanner;
import android.bluetooth.le.ScanCallback;
import android.bluetooth.le.ScanRecord;
import android.bluetooth.le.ScanResult;
import android.content.Context;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.util.Log;
import java.util.ArrayList;
import java.util.Locale;
import java.util.UUID;
import me.fere.rookscore.RookWire.Phase;

// Permission is granted by the Activity before start. It can be revoked during any operation.
@SuppressLint("MissingPermission")
final class ProReceiver extends BluetoothGattCallback {
    interface Events {
        void state(Phase phase, Integer status);
        void choice(int index, boolean pro, int rssi);
        void data(byte[] value);
        void tick();
    }

    private enum Step { OFF, SCANNING, LINK, MTU, SERVICES, SUBSCRIPTION, ENABLE, RECEIVING, RETRY, SUSPENDED }
    private static final UUID SERVICE = UUID.fromString(RookWire.service);
    private static final UUID NOTIFY = UUID.fromString(RookWire.notifyID);
    private static final UUID CONTROL = UUID.fromString(RookWire.command);
    private static final UUID WRITE = UUID.fromString(RookWire.writeID);
    private static final UUID CCCD = UUID.fromString("00002902-0000-1000-8000-00805f9b34fb");
    private final Context context;
    private final Events events;
    private final Handler scheduler;
    private final ArrayList<BluetoothDevice> choices = new ArrayList<>();
    private BluetoothLeScanner scanner;
    private BluetoothGatt current;
    private BluetoothDevice chosen;
    private BluetoothGattCharacteristic input, output;
    private BluetoothGattDescriptor subscription;
    private Step step = Step.OFF;
    private int retries;

    ProReceiver(Context owner, Events events, Looper looper) {
        this.context = owner;
        this.events = events;
        scheduler = new Handler(looper);
    }

    private void guarded(Runnable action) {
        try {
            action.run();
        } catch (SecurityException revoked) {
            finish(Phase.permission, null);
        } catch (IllegalStateException | IllegalArgumentException unavailable) {
            Log.w("RookScore", "Radio rejected " + step + " (" + unavailable.getClass().getSimpleName() + ")");
            finish(Phase.failed, null);
        }
    }

    private final ScanCallback search = new ScanCallback() {
        @Override public void onScanFailed(int code) {
            scheduler.post(() -> {
                if (step == Step.SCANNING && scanner != null) finish(Phase.failed, code);
            });
        }
        @Override public void onScanResult(int type, ScanResult result) {
            scheduler.post(() -> found(result));
        }
        private void found(ScanResult result) {
            if (step != Step.SCANNING || scanner == null || choices.size() >= 32) return;
            guarded(() -> {
                BluetoothDevice board = result.getDevice();
                if (choices.contains(board)) return;
                ScanRecord record = result.getScanRecord();
                String name = record == null ? null : record.getDeviceName();
                if (name == null) name = board.getName();
                if (name == null) return;
                String n = name.toLowerCase(Locale.ROOT);
                if (!n.startsWith("chessnut") || n.contains("move") || n.contains("air") ||
                    n.contains("evo") || n.contains("go")) return;
                choices.add(board);
                events.choice(choices.size()-1, n.contains("pro"), Math.max(-255, Math.min(127, result.getRssi())));
            });
        }
    };

    // Keep the selected GATT link briefly during a screen change. Ignore
    // notifications and never advance the result clock until a fresh report.
    boolean suspend() {
        if (step != Step.RECEIVING || current == null) return false;
        step = Step.SUSPENDED;
        scheduler.removeCallbacks(clock);
        scheduler.postDelayed(release, 60_000);
        return true;
    }

    private final Runnable release = () -> {
        if (step == Step.SUSPENDED) clearLink();
    };

    void resume() {
        if (step != Step.SUSPENDED) return;
        scheduler.removeCallbacks(release);
        if (current == null) {
            connect();
            return;
        }
        guarded(() -> {
            step = Step.ENABLE;
            events.state(Phase.connecting, null);
            if (step != Step.ENABLE) return;
            if (!enable(current)) { finish(Phase.failed, null); return; }
            scheduler.postDelayed(deadline, 14_000);
        });
    }

    // Only the user-selected peer may be resumed, within this Activity.
    static final class Resume {
        private final BluetoothDevice board;
        private Resume(BluetoothDevice board) { this.board = board; }
    }

    Resume resumable() {
        return chosen != null && (step == Step.RECEIVING || step == Step.RETRY || step == Step.LINK)
            ? new Resume(chosen) : null;
    }

    void start(Resume resume) {
        if (step != Step.OFF) return;
        guarded(() -> {
            BluetoothManager manager = context.getSystemService(BluetoothManager.class);
            BluetoothAdapter adapter = manager == null ? null : manager.getAdapter();
            if (adapter == null || !adapter.isEnabled()) { finish(Phase.unavailable, null); return; }
            if (resume != null) {
                chosen = resume.board;
                connect();
                return;
            }
            scanner = adapter.getBluetoothLeScanner();
            if (scanner == null) { finish(Phase.unavailable, null); return; }
            step = Step.SCANNING;
            events.state(Phase.searching, null);
            scanner.startScan(search);
            scheduler.postDelayed(() -> {
                if (step != Step.SCANNING) return;
                stopScanning();
                if (choices.isEmpty()) finish(Phase.notfound, null);
            }, 12_000);
        });
    }

    void choose(int slot) {
        if (step != Step.SCANNING || slot < 0 || slot >= choices.size()) return;
        stopScanning();
        chosen = choices.get(slot);
        choices.clear();
        connect();
    }

    private void connect() {
        guarded(() -> {
            step = Step.LINK;
            events.state(Phase.connecting, null);
            current = chosen.connectGatt(context, false, this, BluetoothDevice.TRANSPORT_LE,
                BluetoothDevice.PHY_LE_1M_MASK, scheduler);
            if (current == null) { finish(Phase.failed, null); return; }
            scheduler.postDelayed(deadline, 14_000);
        });
    }

    private final Runnable deadline = () -> finish(Phase.failed, null);
    private final Runnable clock = new Runnable() {
        @Override public void run() {
            if (step != Step.RECEIVING) return;
            events.tick();
            if (step == Step.RECEIVING) scheduler.postDelayed(this, 75);
        }
    };

    private void stopScanning() {
        BluetoothLeScanner old = scanner;
        scanner = null;
        if (old == null) return;
        try { old.stopScan(search); }
        catch (SecurityException | IllegalStateException e) {
            Log.w("RookScore", "Scan cleanup failed (" + e.getClass().getSimpleName() + "). Later results are ignored.");
        }
    }

    private void clearLink() {
        scheduler.removeCallbacksAndMessages(null);
        BluetoothGatt old = current;
        current = null;
        input = null;
        output = null;
        subscription = null;
        if (old == null) return;
        try { old.close(); }
        catch (SecurityException | IllegalStateException e) {
            Log.w("RookScore", "Radio cleanup failed (" + e.getClass().getSimpleName() + "). This link is retired.");
        }
    }

    void close() {
        step = Step.OFF;
        stopScanning();
        clearLink();
        choices.clear();
        chosen = null;
    }
    private void finish(Phase phase, Integer status) {
        close();
        events.state(phase, status);
    }

    @Override public void onConnectionStateChange(BluetoothGatt g, int status, int state) {
        if (g != current) return;
        if (state == BluetoothProfile.STATE_DISCONNECTED || status != BluetoothGatt.GATT_SUCCESS) {
            clearLink();
            if (step == Step.SUSPENDED) return;
            if (retries >= 3) { finish(Phase.lost, status); return; }
            step = Step.RETRY;
            events.state(Phase.retrying, status);
            if (step == Step.RETRY) scheduler.postDelayed(this::connect, 400L << retries++);
        } else if (state == BluetoothProfile.STATE_CONNECTED && step == Step.LINK) {
            guarded(() -> {
                step = Step.MTU;
                if (!g.requestMtu(500)) finish(Phase.failed, null);
            });
        }
    }

    @Override public void onMtuChanged(BluetoothGatt g, int mtu, int status) {
        if (g != current || step != Step.MTU) return;
        if (status != BluetoothGatt.GATT_SUCCESS || mtu < 39) { finish(Phase.failed, status); return; }
        guarded(() -> {
            step = Step.SERVICES;
            if (!g.discoverServices()) finish(Phase.failed, null);
        });
    }

    @SuppressWarnings("deprecation")
    private boolean subscribe(BluetoothGatt g) {
        byte[] enabled = BluetoothGattDescriptor.ENABLE_NOTIFICATION_VALUE.clone();
        if (Build.VERSION.SDK_INT >= 33)
            return g.writeDescriptor(subscription, enabled) == BluetoothStatusCodes.SUCCESS;
        return subscription.setValue(enabled) && g.writeDescriptor(subscription);
    }

    @Override public void onServicesDiscovered(BluetoothGatt g, int status) {
        if (g != current || step != Step.SERVICES) return;
        if (status != BluetoothGatt.GATT_SUCCESS) { finish(Phase.failed, status); return; }
        guarded(() -> {
            BluetoothGattService board = g.getService(SERVICE);
            BluetoothGattService commands = g.getService(CONTROL);
            if (board == null || commands == null) { finish(Phase.failed, null); return; }
            input = board.getCharacteristic(NOTIFY);
            output = commands.getCharacteristic(WRITE);
            if (input == null || output == null ||
                (input.getProperties() & BluetoothGattCharacteristic.PROPERTY_NOTIFY) == 0 ||
                (output.getProperties() & (BluetoothGattCharacteristic.PROPERTY_WRITE |
                    BluetoothGattCharacteristic.PROPERTY_WRITE_NO_RESPONSE)) == 0) {
                finish(Phase.failed, null); return;
            }
            subscription = input.getDescriptor(CCCD);
            step = Step.SUBSCRIPTION;
            if (subscription == null || !g.setCharacteristicNotification(input, true) || !subscribe(g))
                finish(Phase.failed, null);
        });
    }

    @SuppressWarnings("deprecation")
    private boolean enable(BluetoothGatt g) {
        int mode = (output.getProperties() & BluetoothGattCharacteristic.PROPERTY_WRITE) != 0 ?
            BluetoothGattCharacteristic.WRITE_TYPE_DEFAULT : BluetoothGattCharacteristic.WRITE_TYPE_NO_RESPONSE;
        if (Build.VERSION.SDK_INT >= 33)
            return g.writeCharacteristic(output, RookWire.enable(), mode) == BluetoothStatusCodes.SUCCESS;
        output.setWriteType(mode);
        return output.setValue(RookWire.enable()) && g.writeCharacteristic(output);
    }

    @Override public void onDescriptorWrite(BluetoothGatt g, BluetoothGattDescriptor d, int status) {
        if (g != current || d != subscription || step != Step.SUBSCRIPTION) return;
        if (status != BluetoothGatt.GATT_SUCCESS) { finish(Phase.failed, status); return; }
        guarded(() -> {
            step = Step.ENABLE;
            if (!enable(g)) finish(Phase.failed, null);
        });
    }

    @Override public void onCharacteristicWrite(BluetoothGatt g, BluetoothGattCharacteristic c, int status) {
        if (g != current || c != output || step != Step.ENABLE) return;
        if (status != BluetoothGatt.GATT_SUCCESS) { finish(Phase.failed, status); return; }
        step = Step.RECEIVING;
        scheduler.removeCallbacks(deadline);
        events.state(Phase.online, null);
        scheduler.postDelayed(clock, 75);
    }

    @Override public void onCharacteristicChanged(BluetoothGatt g, BluetoothGattCharacteristic c, byte[] data) {
        if (g != current || c != input || (step != Step.RECEIVING && step != Step.ENABLE && step != Step.SUBSCRIPTION)) return;
        events.data(data == null || data.length > 128 ? new byte[0] : data.clone());
    }

    @SuppressWarnings("deprecation")
    @Override public void onCharacteristicChanged(BluetoothGatt g, BluetoothGattCharacteristic c) {
        if (Build.VERSION.SDK_INT < 33) onCharacteristicChanged(g, c, c.getValue());
    }
}
