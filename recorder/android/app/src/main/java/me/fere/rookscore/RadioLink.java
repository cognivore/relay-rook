package me.fere.rookscore;

import android.content.Context;
import android.os.Handler;
import android.os.HandlerThread;
import android.os.Looper;
import android.os.SystemClock;
import android.util.Base64;
import java.util.concurrent.atomic.AtomicInteger;
import me.fere.rookscore.RookWire.Phase;

// Bluetooth callbacks and the hold clock share one ordered queue, independent
// of WebView painting. Only immutable observations cross to the activity.
final class RadioLink implements ProReceiver.Events {
    sealed interface Event permits State, Choice, Data, Tick {}
    record State(Phase phase, Integer code) implements Event {}
    record Choice(int slot, boolean pro, int rssi) implements Event {}
    record Data(String base64) implements Event {}
    enum Tick implements Event { NOW }
    interface Sink { void receive(long at, Event event); }

    private final Handler main = new Handler(Looper.getMainLooper());
    private final HandlerThread thread = new HandlerThread("Rook board");
    private final Handler commands;
    private final ProReceiver receiver;
    private final Sink sink;
    private final AtomicInteger waiting = new AtomicInteger();

    // Owned by the main looper.
    private boolean closed;
    private long foreground;
    // Owned by the board looper.
    private long observing;
    private boolean held, paused, overflow;
    private ProReceiver.Resume target;

    RadioLink(Context owner, Sink sink) {
        this.sink = sink;
        thread.start();
        // Separate handlers on this looper keep receiver cleanup from erasing
        // queued lifecycle commands such as resume and close.
        commands = new Handler(thread.getLooper());
        receiver = new ProReceiver(owner.getApplicationContext(), this, thread.getLooper());
        commands.post(() -> receiver.start(null));
    }

    private void emit(long at, Event event) {
        if (paused || overflow) return;
        if (waiting.get() >= 128) {
            overflow = true;
            commands.post(receiver::close);
            main.post(() -> {
                if (!closed) sink.receive(SystemClock.elapsedRealtime(), new State(Phase.overload, null));
            });
            return;
        }
        long ticket = observing;
        waiting.incrementAndGet();
        main.post(() -> {
            waiting.decrementAndGet();
            if (!closed && ticket == foreground) sink.receive(at, event);
        });
    }

    @Override public void state(Phase phase, Integer code) {
        emit(SystemClock.elapsedRealtime(), new State(phase, code));
    }
    @Override public void choice(int slot, boolean pro, int rssi) {
        emit(SystemClock.elapsedRealtime(), new Choice(slot, pro, rssi));
    }
    @Override public void data(byte[] packet) {
        emit(SystemClock.elapsedRealtime(), new Data(Base64.encodeToString(packet, Base64.NO_WRAP)));
    }
    @Override public void tick() {
        emit(SystemClock.elapsedRealtime(), Tick.NOW);
    }

    void choose(int slot) {
        commands.post(() -> { if (!paused && !overflow) receiver.choose(slot); });
    }
    void suspend() {
        ++foreground;
        commands.post(() -> {
            paused = true;
            held = receiver.suspend();
            if (!held) {
                target = receiver.resumable();
                receiver.close();
            }
        });
    }
    void resume() {
        long ticket = ++foreground;
        commands.post(() -> {
            observing = ticket;
            paused = false;
            if (overflow) stateAfterOverload(ticket);
            else if (held) receiver.resume();
            else if (target != null) receiver.start(target);
            else state(Phase.paused, null);
            target = null;
        });
    }
    private void stateAfterOverload(long ticket) {
        main.post(() -> {
            if (!closed && foreground == ticket) sink.receive(SystemClock.elapsedRealtime(), new State(Phase.overload, null));
        });
    }
    void close() {
        if (closed) return;
        closed = true;
        commands.postAtFrontOfQueue(() -> {
            receiver.close();
            thread.quit();
        });
    }
}
