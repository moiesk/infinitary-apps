import XCTest

/// Temporary: the steps that press a control under a card's body, each run as it was and with the wait, while the body's
/// drawn height is held and let go during the press.
enum DrawHold {
    static let probing = true
    nonisolated(unsafe) static var beforeTap: (() -> Void)?
    nonisolated(unsafe) static var tapped: Date?
    nonisolated(unsafe) static var held = 0
    nonisolated(unsafe) private static var listening = false

    static func post(_ name: String) {
        CFNotificationCenterPostNotification(CFNotificationCenterGetDarwinNotifyCenter(),
                                             CFNotificationName("com.getinfinitary.test.\(name)" as CFString), nil, nil, true)
    }

    static func listen() {
        guard !listening else { return }
        listening = true
        CFNotificationCenterAddObserver(CFNotificationCenterGetDarwinNotifyCenter(), nil, { _, _, _, _, _ in DrawHold.held += 1 },
                                        "com.getinfinitary.test.held-draw" as CFString, nil, .deliverImmediately)
    }

    static func release(after seconds: Double) {
        DispatchQueue.global(qos: .userInteractive).asyncAfter(deadline: .now() + seconds) { DrawHold.post("release-draw") }
    }
}

extension PhoneJourney {
    private static let delays: [Double] = [0, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.8]

    private func launchHolding() async throws {
        app.launchEnvironment["INFINITARY_TEST_HOLD_DRAW"] = "1"
        DrawHold.listen()
        try await launchJoined()
        waitForShownBodyRevealed()
    }

    private var bodyFrame: CGRect { app.webViews.matching(identifier: "card-body").firstMatch.frame }

    /// One card, its draw held, then the press. The old step lets the draw go `delay` seconds after the press began; the
    /// new one lets it go as long after its own start as the old one did.
    private func round(_ name: String, delay: Double, releaseAt: Double?, raise: () async throws -> XCUIElement,
                       reveals: Bool, landed: () -> Bool) async throws -> (landed: Bool, release: Double) {
        DrawHold.held = 0; DrawHold.tapped = nil; DrawHold.beforeTap = nil
        DrawHold.post("arm-draw")
        try await Task.sleep(for: .milliseconds(300))
        let target = try await raise()
        XCTAssertTrue(target.waitForPresence(timeout: 10), app.debugDescription)
        // The notification arrives on the main queue, which a nested run loop inside this async test never drains.
        for _ in 0..<200 where DrawHold.held == 0 { try await Task.sleep(for: .milliseconds(50)) }
        let marker = app.descendants(matching: .any).matching(identifier: "frame-drawn").firstMatch
        let before = target.frame, body = bodyFrame
        let holding = !marker.exists
        print("DRAW-HOLD \(name) before the press: held=\(DrawHold.held) holding=\(holding) body=\(body) target=\(before)")
        XCTAssertTrue(DrawHold.held > 0 && holding, "The body's draw was not held\n\(app.debugDescription)")
        let start = Date()
        var release = releaseAt ?? 0
        if let releaseAt {
            DrawHold.release(after: releaseAt)
            waitForShownBodyRevealed()
        } else {
            DrawHold.beforeTap = {
                DrawHold.beforeTap = nil
                release = Date().timeIntervalSince(start) + delay
                DrawHold.release(after: delay)
            }
        }
        if reveals { reveal(target) }
        tapOnPhone(target)
        let tapped = DrawHold.tapped.map { $0.timeIntervalSince(start) } ?? -1
        let result = landed()
        let after = target.exists ? "\(target.frame)" : "gone", drawn = bodyFrame
        print("DRAW-HOLD \(name) step=\(releaseAt == nil ? "old" : "new") delay=\(delay) release=\(release) tapReturned=\(tapped) landed=\(result) target \(before) -> \(after) body \(body) -> \(drawn)")
        return (result, release)
    }

    private func sweep(_ name: String, reveals: Bool = true, raise: () async throws -> XCUIElement, landed: () -> Bool,
                       tidy: () async throws -> Void) async throws {
        var old = 0, new = 0
        for delay in Self.delays {
            let first = try await round(name, delay: delay, releaseAt: nil, raise: raise, reveals: reveals, landed: landed)
            if first.landed { old += 1; try await tidy() }
            let second = try await round(name, delay: delay, releaseAt: first.release, raise: raise, reveals: reveals, landed: landed)
            if second.landed { new += 1; try await tidy() }
        }
        print("DRAW-HOLD \(name) TOTAL old \(old) of \(Self.delays.count) landed, new \(new) of \(Self.delays.count) landed")
        XCTAssertEqual(new, Self.delays.count, "A press after the wait missed")
        XCTAssertLessThan(old, Self.delays.count, "No press without the wait missed")
    }

    func probeThread() async throws {
        try await launchHolding()
        let back = app.descendants(matching: .any).matching(identifier: "card-back").firstMatch
        for ended in ["task-ended-card", "ended-card"] {
            let raise: () async throws -> XCUIElement = { [self] in
                let fixture = try await home("\(ended)-fixture")
                showCard(try XCTUnwrap(fixture["title"] as? String))
                XCTAssertTrue(app.staticTexts[try XCTUnwrap(fixture["chip"] as? String)].waitForPresence(timeout: 10), app.debugDescription)
                return app.buttons["thread-cue"]
            }
            let landed = { back.waitForExistence(timeout: 5) }
            let tidy: () async throws -> Void = { [self] in
                tapOnPhone(app.buttons["thread-return"])
                XCTAssertTrue(back.waitForAbsence(timeout: 10), app.debugDescription)
            }
            if ended == "task-ended-card" {
                try await sweep(ended, raise: raise, landed: landed, tidy: tidy)
            } else {
                let only = try await round(ended, delay: 0.2, releaseAt: nil, raise: raise, reveals: true, landed: landed)
                if only.landed { try await tidy() }
            }
        }
    }

    func probeReply() async throws {
        try await launchHolding()
        let reply = app.textFields["card-reply"]
        try await sweep("reply", raise: { [self] in
            _ = try await home("empty-cards")
            XCTAssertTrue(reply.waitForAbsence(timeout: 10), app.debugDescription)
            focusForPhoneTyping(app.textFields["message-box"], in: app)
            let card = try await home("conversation-crew-card")
            XCTAssertTrue(cardHeading(try XCTUnwrap(card["title"] as? String)).waitForPresence(timeout: 10), app.debugDescription)
            return reply
        }, landed: {
            waitForPhonePredicate(NSPredicate(format: "hasKeyboardFocus == true"), object: reply, timeout: 5) == .completed
        }, tidy: {})
    }

    func probeFile() async throws {
        try await launchHolding()
        let viewerClose = app.buttons.matching(NSPredicate(format: "identifier == 'close' OR label == 'close'")).firstMatch
        // As the step is: the file's Open is pressed with no reveal before it.
        try await sweep("file", reveals: false, raise: { [self] in
            _ = try await home("empty-cards")
            let fixture = try await home("answer-note-fixture")
            showCard(try XCTUnwrap(fixture["title"] as? String))
            return app.otherElements.matching(identifier: "card-file-row").element(boundBy: 0).buttons["card-file-open"]
        }, landed: { viewerClose.waitForExistence(timeout: 8) }, tidy: { [self] in
            tapOnPhone(viewerClose)
            XCTAssertTrue(viewerClose.waitForAbsence(timeout: 10), app.debugDescription)
        })
    }
}
