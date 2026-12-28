import CoreBluetooth
import Foundation

@MainActor
final class ProReceiver: NSObject, @preconcurrency CBCentralManagerDelegate, @preconcurrency CBPeripheralDelegate {
    typealias Phase = RookWire.Phase
    enum Report {
        case state(Phase, Int?)
        case choice(Int, Bool, Int)
        case bytes(Data)
        case tick
    }
    private let emit: (Report) -> Void
    private var manager: CBCentralManager?
    private var devices: [CBPeripheral] = []
    private var active: CBPeripheral?
    private var input: CBCharacteristic?
    private var output: CBCharacteristic?
    private var pending: Task<Void, Never>?
    private var phase = Phase.stopped
    private var enabling = false
    private var retries = 0
    private let service = CBUUID(string: RookWire.service)
    private let control = CBUUID(string: RookWire.command)
    private let notify = CBUUID(string: RookWire.notifyID)
    private let write = CBUUID(string: RookWire.writeID)

    init(emit: @escaping (Report) -> Void) { self.emit = emit }
    private var requested: UUID?
    var resumable: UUID? {
        switch phase {
        case .online, .retrying, .connecting: active?.identifier
        default: nil
        }
    }
    func start(resuming id: UUID? = nil) {
        guard manager == nil else { return }
        requested = id
        manager = CBCentralManager(delegate: self, queue: .main,
            options: [CBCentralManagerOptionShowPowerAlertKey: false])
    }

    private func later(_ millis: Int, perform: @escaping @MainActor () -> Void) {
        pending?.cancel()
        pending = Task {
            do { try await Task.sleep(for: .milliseconds(millis)) } catch { return }
            guard !Task.isCancelled else { return }
            perform()
        }
    }
    private func change(_ state: Phase, code: Int? = nil) {
        phase = state
        emit(.state(state, code))
    }
    private func clear() {
        pending?.cancel()
        pending = nil
        input = nil
        output = nil
        enabling = false
    }
    func close(_ state: Phase? = nil, error: Error? = nil) {
        clear()
        let central = manager
        manager = nil
        requested = nil
        central?.delegate = nil
        central?.stopScan()
        if let device = active {
            device.delegate = nil
            if device.state != .disconnected { central?.cancelPeripheralConnection(device) }
        }
        devices.removeAll()
        active = nil
        phase = .stopped
        if let state { change(state, code: (error as NSError?)?.code) }
    }
    func centralManagerDidUpdateState(_ central: CBCentralManager) {
        guard central === manager else { return }
        switch central.state {
        case .poweredOn:
            guard phase == .stopped else { return }
            if let target = requested {
                requested = nil
                guard let board = central.retrievePeripherals(withIdentifiers: [target]).first,
                      board.identifier == target else { close(.notfound); return }
                active = board
                connect()
                return
            }
            change(.searching)
            central.scanForPeripherals(withServices: nil,
                options: [CBCentralManagerScanOptionAllowDuplicatesKey: false])
            later(12_000) { [weak self] in
                guard let self, self.phase == .searching else { return }
                self.manager?.stopScan()
                if self.devices.isEmpty { self.close(.notfound) }
            }
        case .unauthorized: close(.permission)
        case .unknown, .resetting:
            if phase != .stopped { close(.unavailable) }
            else { later(8_000) { [weak self] in self?.close(.unavailable) } }
        default: close(.unavailable)
        }
    }
    func centralManager(_ central: CBCentralManager, didDiscover peripheral: CBPeripheral,
                        advertisementData: [String: Any], rssi RSSI: NSNumber) {
        guard central === manager, phase == .searching, devices.count < 32,
              !devices.contains(where: { $0.identifier == peripheral.identifier }),
              let raw = advertisementData[CBAdvertisementDataLocalNameKey] as? String ?? peripheral.name else { return }
        let name = raw.lowercased()
        guard name.hasPrefix("chessnut"),
              !["move", "air", "evo", "go"].contains(where: name.contains) else { return }
        devices.append(peripheral)
        emit(.choice(devices.count - 1, name.contains("pro"), min(127, max(-255, RSSI.intValue))))
    }
    func choose(_ slot: Int) {
        guard phase == .searching, devices.indices.contains(slot) else { return }
        manager?.stopScan()
        active = devices[slot]
        devices.removeAll()
        connect()
    }
    private func connect() {
        guard let device = active, let manager else { return }
        clear()
        device.delegate = self
        change(.connecting)
        manager.connect(device)
        later(14_000) { [weak self] in self?.close(.failed) }
    }
    func centralManager(_ central: CBCentralManager, didConnect peripheral: CBPeripheral) {
        guard central === manager, active === peripheral, phase == .connecting else { return }
        peripheral.discoverServices([service, control])
    }
    private func reconnect(_ error: Error?) {
        active?.delegate = nil
        clear()
        guard retries < 3 else { close(.lost, error: error); return }
        retries += 1
        change(.retrying, code: (error as NSError?)?.code)
        later(400 << (retries - 1)) { [weak self] in self?.connect() }
    }
    func centralManager(_ central: CBCentralManager, didFailToConnect peripheral: CBPeripheral, error: Error?) {
        guard central === manager, active === peripheral, phase == .connecting else { return }
        reconnect(error)
    }
    func centralManager(_ central: CBCentralManager, didDisconnectPeripheral peripheral: CBPeripheral, error: Error?) {
        guard central === manager, active === peripheral, phase == .online || phase == .connecting else { return }
        reconnect(error)
    }
    func peripheral(_ p: CBPeripheral, didDiscoverServices error: Error?) {
        guard p === active, phase == .connecting else { return }
        guard error == nil, let board = p.services?.first(where: { $0.uuid == service }),
              let controls = p.services?.first(where: { $0.uuid == control }) else {
            close(.failed, error: error); return
        }
        p.discoverCharacteristics([notify], for: board)
        p.discoverCharacteristics([write], for: controls)
    }
    func peripheral(_ p: CBPeripheral, didDiscoverCharacteristicsFor s: CBService, error: Error?) {
        guard p === active, phase == .connecting, !enabling else { return }
        guard error == nil else { close(.failed, error: error); return }
        if s.uuid == service {
            guard let c = s.characteristics?.first(where: { $0.uuid == notify && $0.properties.contains(.notify) }) else {
                close(.failed); return
            }
            input = c
        } else if s.uuid == control {
            guard let c = s.characteristics?.first(where: { $0.uuid == write }),
                  !c.properties.intersection([.write, .writeWithoutResponse]).isEmpty else { close(.failed); return }
            output = c
        }
        if let input, output != nil {
            enabling = true
            p.setNotifyValue(true, for: input)
        }
    }
    func peripheral(_ p: CBPeripheral, didUpdateNotificationStateFor c: CBCharacteristic, error: Error?) {
        guard p === active, c === input else { return }
        guard error == nil, c.isNotifying, let output else { close(.failed, error: error); return }
        guard phase == .connecting, enabling else { return }
        enabling = false
        let enabled = Data(RookWire.enable)
        if output.properties.contains(.write) {
            p.writeValue(enabled, for: output, type: .withResponse)
        } else if p.canSendWriteWithoutResponse {
            p.writeValue(enabled, for: output, type: .withoutResponse)
            online()
        } else { close(.failed) }
    }
    func peripheral(_ p: CBPeripheral, didWriteValueFor c: CBCharacteristic, error: Error?) {
        guard p === active, c === output, phase == .connecting else { return }
        if let error { close(.failed, error: error) } else { online() }
    }
    private func online() {
        pending?.cancel()
        change(.online)
        pending = Task { [weak self] in
            while !Task.isCancelled {
                do { try await Task.sleep(for: .milliseconds(75)) } catch { return }
                guard !Task.isCancelled, self?.phase == .online else { return }
                self?.emit(.tick)
            }
        }
    }
    func peripheral(_ p: CBPeripheral, didUpdateValueFor c: CBCharacteristic, error: Error?) {
        guard p === active, c === input, phase == .connecting || phase == .online else { return }
        guard error == nil else { close(.failed, error: error); return }
        if let value = c.value, value.count <= 128 { emit(.bytes(value)) }
        else { emit(.bytes(Data())) }
    }
}
