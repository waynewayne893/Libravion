// Exercise the actual signed bundle via LaunchServices with no browser,
// shell launcher, Accessibility access or user account. The optional personal
// mode is for a clean first installation only. Existing data is never adopted.
import AppKit
import Foundation
import Darwin
import CryptoKit

func require(_ condition: Bool, _ message: String) {
    if !condition {
        FileHandle.standardError.write(Data((message + "\n").utf8))
        exit(1)
    }
}

let args = CommandLine.arguments
let image = args.count == 5 && args[3] == "image"
// Same-schema launch and backup recovery are distinct from an updater install.
let continuity = args.count == 5 && args[3] == "continuity"
require(image || continuity || args.count == 4 || (args.count == 5 && args[3] == "migration"),
        "Expected app-path, commit and scratch, image <executable-sha256>, migration [prior app], continuity <archived 440 app> or first-install")
let installed = args[3] == "first-install"
let migration = args[3] == "migration" || continuity
require(installed || migration || image || args[3] == "scratch", "Unknown profile")
let candidate = URL(fileURLWithPath: args[1]).standardizedFileURL
let prior = migration && args.count == 5 ? URL(fileURLWithPath: args[4]).standardizedFileURL : nil
let fm = FileManager.default
let id = "com.libravion.desktop.personal"
let existing = NSRunningApplication.runningApplications(withBundleIdentifier: id)
require(existing.isEmpty, "Already running. No launch or termination attempted.")
func verifyBundle(_ app: URL, commit: String) throws {
    require(app.lastPathComponent == "Libravion.app" && app.resolvingSymlinksInPath().path == app.path,
            "Expected a canonical bundle")
    require(!installed || app.path == "/Applications/Libravion.app", "Wrong Applications path")
    let info = Bundle(url: app)?.infoDictionary
    require(info?["CFBundleIdentifier"] as? String == id &&
            info?["LibravionSourceCommit"] as? String == commit, "Incorrect source identity")
    let signature = Process()
    signature.executableURL = URL(fileURLWithPath: "/usr/bin/codesign")
    signature.arguments = ["--verify", "--strict", "--deep", app.path]
    try signature.run()
    signature.waitUntilExit()
    require(signature.terminationStatus == 0, "Invalid local seal")
}
try verifyBundle(candidate, commit: args[2])
if image {
    let binary = candidate.appendingPathComponent("Contents/MacOS/Libravion")
    let volume = try binary.resourceValues(forKeys: [.volumeIsReadOnlyKey])
    let bytes = try Data(contentsOf: binary, options: .mappedIfSafe)
    let sha = SHA256.hash(data: bytes).map { String(format: "%02x", $0) }.joined()
    require(volume.volumeIsReadOnly == true && sha == args[4], "Expected a pinned read-only image")
}
var priorSchema = 11
if let prior {
    // Only archived, independently pinned local artifacts may seed the scratch root.
    let v12 = Bundle(url: prior)?.infoDictionary?["LibravionSourceCommit"] as? String == "809783f15af5045ecc999fb765ffebc02f9c2617"
    let v13 = Bundle(url: prior)?.infoDictionary?["LibravionSourceCommit"] as? String == "1f0def67a4bcb18a814612e4665c9c057e0e041d"
    priorSchema = continuity ? 14 : v13 ? 13 : v12 ? 12 : 11
    let source440 = "ab6aa0d5ef16d78880b8f60f3798a8ebc6aa1e5c"
    if continuity {
        let info = Bundle(url: candidate)?.infoDictionary
        require(prior.path != "/Applications/Libravion.app" && candidate.path != "/Applications/Libravion.app" &&
                args[2] != source440 && (Int(info?["CFBundleVersion"] as? String ?? "") ?? 0) > 440 &&
                Bundle(url: prior)?.infoDictionary?["LibravionVersion"] as? String == "0.2.0-preview.12",
                "Continuity needs an archived Build 440 and a newer local build")
    }
    try verifyBundle(prior, commit: continuity ? source440 : v13 ? "1f0def67a4bcb18a814612e4665c9c057e0e041d" : v12 ? "809783f15af5045ecc999fb765ffebc02f9c2617"
                                       : "b536fcddececc6b2851413a70b8c8aeaad7766b1")
    let file = prior.appendingPathComponent("Contents/MacOS/Libravion")
    let bytes = try Data(contentsOf: file, options: .mappedIfSafe)
    let sha = SHA256.hash(data: bytes).map { String(format: "%02x", $0) }.joined()
    let expected = continuity ? "d095af9568d7dc822154f11b88aa67cc40917e6bcde01ad59890a53375c54336"
                       : v13 ? "f728f2861b2a9e52ee856ddb21b14ab86d49ca27a176423cfb730dc45eb8f635" : v12 ? "6f0271674b6bfa4a386106ff47abbb69f83f96992d2e4d953e30489fbd50a363"
                       : "26b313c32118256b754fcec951d0f6b1e5ac0e9abc63ae15c53d4a59b520eb9f"
    require(prior.path != candidate.path && sha == expected, "Unexpected prior build")
    print("prior=\(continuity ? 440 : v13 ? 318 : v12 ? 314 : 288) source_and_executable_pinned=true")
}

let scratch = URL(fileURLWithPath: "/private/tmp/libravion-launch-\(UUID().uuidString)")
let personal = fm.homeDirectoryForCurrentUser.appendingPathComponent("Library/Application Support/\(id)")
let root = installed ? personal : scratch.appendingPathComponent(id)
var st = stat()
require(lstat(root.path, &st) == -1 && errno == ENOENT, "Existing or inaccessible data root")
if !installed {
    try fm.createDirectory(at: scratch, withIntermediateDirectories: false, attributes: [.posixPermissions: 0o700])
}
let database = root.appendingPathComponent("workspace-v1/workspace.sqlite3")
let marker = root.appendingPathComponent(".libravion-personal")
func until(_ seconds: Double, _ done: () -> Bool) -> Bool {
    let deadline = Date(timeIntervalSinceNow: seconds)
    while Date() < deadline && !done() {
        RunLoop.current.run(until: Date(timeIntervalSinceNow: 0.1))
    }
    return done()
}
func fileID(_ url: URL) throws -> UInt64 {
    let mode = try fm.attributesOfItem(atPath: url.path)
    require(mode[.type] as? FileAttributeType == .typeRegular, "Not a regular file")
    return (mode[.systemFileNumber] as! NSNumber).uint64Value
}

// Only touch a scratch root this process has just created. Use the archived
// build when supplied, otherwise reconstruct v11 from an empty v14 schema.
// No existing profile, authorization or personal database is ever imported.
func ownsFixture(_ path: URL) -> Bool {
    // Foundation may shorten /private/tmp to /tmp even when the path has no links.
    // Check the physical path without that spelling change and pin the created file.
    guard migration, path == database, let expectedID = dbID,
          path.path == scratch.path + "/" + id + "/workspace-v1/workspace.sqlite3",
          let resolved = realpath(path.path, nil) else { return false }
    defer { free(resolved) }
    var dir = stat()
    var info = stat()
    return String(cString: resolved) == path.path &&
        lstat(scratch.path, &dir) == 0 && dir.st_uid == geteuid() &&
        (dir.st_mode & S_IFMT) == S_IFDIR && (dir.st_mode & 0o777) == 0o700 &&
        lstat(path.path, &info) == 0 && (info.st_mode & S_IFMT) == S_IFREG &&
        info.st_ino == expectedID && info.st_nlink == 1 && info.st_uid == geteuid()
}

func sql(_ path: URL, _ statement: String, writable: Bool = false) throws -> String {
    let sqlite = Process()
    sqlite.executableURL = URL(fileURLWithPath: "/usr/bin/sqlite3")
    if writable {
        require(ownsFixture(path), "Refused non-fixture mutation")
    }
    sqlite.arguments = ["-batch", "-bail", "-init", "/dev/null"] + (writable ? [] : ["-readonly"]) +
        [path.path, statement]
    let stdout = Pipe()
    sqlite.standardOutput = stdout
    try sqlite.run()
    let bytes = stdout.fileHandleForReading.readDataToEndOfFile()
    sqlite.waitUntilExit()
    require(sqlite.terminationStatus == 0, "Fixture query failed")
    return String(decoding: bytes, as: UTF8.self)
}

let snapshot = scratch.appendingPathComponent("pre-candidate.sqlite")
var snapshotID: UInt64?
var snapshotDigest: SHA256.Digest?

func checkSnapshot() throws {
    let identity = try fileID(snapshot)
    let bytes = try Data(contentsOf: snapshot)
    require(continuity && identity == snapshotID && SHA256.hash(data: bytes) == snapshotDigest,
            "Scratch backup changed before recovery")
}

func verifyMigration(pass: Int) throws {
    if pass == 1 {
        let extraCount = prior == nil || priorSchema >= 12 ? """
            + (SELECT count(*) FROM project_local_resources) + (SELECT count(*) FROM local_cli_bindings)
            """ : ""
        let empty = try sql(database, """
            SELECT (SELECT count(*) FROM projects) + (SELECT count(*) FROM sessions) +
                   (SELECT count(*) FROM turns) + (SELECT count(*) FROM project_context_revisions) +
                   (SELECT count(*) FROM google_desktop_client) \(extraCount);
            """)
        require(empty == "0\n", "Migration requires an empty scratch workspace")
        let reconstruct = prior == nil ? """
            DROP TABLE workflow_relay_history;
            DROP TABLE workflow_relay;
            DROP TABLE workflow_interlock;
            DROP INDEX workflow_recent_attempts;
            DROP TABLE workflow_previews;
            DROP TABLE workflow_attempts;
            DROP TABLE workflow_events;
            DROP TABLE workflows;
            DROP TABLE human_terminal_runs;
            DROP TABLE local_cli_bindings;
            DROP TABLE project_local_resources;
            PRAGMA user_version=11;
            """ : ""
        let v12Resource = priorSchema >= 12 ? """
            INSERT INTO project_local_resources VALUES(1,lower(hex(zeroblob(32))),lower(hex(zeroblob(32))),'');
            """ : ""
        let v13Run = priorSchema >= 13 ? """
            INSERT INTO workflows VALUES(1,1,1,'Review',1,'active','{"definition":{"name":"Review","goal":"Review","nodes":[{"id":"review","title":"Review","kind":"human","agent":null,"dependsOn":[],"goal":"Check","context":"","acceptance":"Record","priority":3,"links":[]}],"policy":{"parallel":1,"maxAgentTurns":0,"maxRetries":1,"ttlMinutes":5,"maxDepth":1}},"nodes":[{"id":"review","state":"waiting","detail":"Review","attempt":0,"result":"","evidence":[],"sessionId":null,"requestId":null}],"usedAgentTurns":0,"expiresAt":4102444800000,"stopRequested":false}');
            """ : ""
        let seeded = try sql(database, """
            PRAGMA foreign_keys=ON;
            BEGIN EXCLUSIVE;
            \(reconstruct)
            INSERT INTO projects VALUES(1,'Cedar');
            \(v12Resource)
            \(v13Run)
            INSERT INTO project_context_revisions VALUES
              (1,'11111111111111111111111111111111',1,'decision','保留','{"kind":"manual"}',10,0),
              (1,'11111111111111111111111111111111',2,'decision','接续','{"kind":"edited"}',11,0);
            INSERT INTO google_desktop_client VALUES(1,'12345-synthetic.apps.googleusercontent.com');
            INSERT INTO sessions VALUES(1,1,'兰花','fixture-thread');
            INSERT INTO sessions VALUES(2,NULL,'历史',NULL);
            INSERT INTO session_lifecycle VALUES(2,1,1);
            UPDATE selection SET project=1,session=1 WHERE id=1;
            INSERT INTO turns(id,session,native_id,prompt,reply,state,request_id)
              VALUES(1,1,'fixture-turn','问题','回答','completed','answered');
            INSERT INTO turns(id,session,prompt,state,request_id) VALUES(2,1,'未确认','pending','pending');
            CREATE TABLE IF NOT EXISTS engineering_runs(
              request TEXT PRIMARY KEY,project INTEGER NOT NULL,session INTEGER NOT NULL,
              thread TEXT,turn TEXT,phase TEXT NOT NULL,tree_exited INTEGER NOT NULL DEFAULT 0);
            INSERT INTO engineering_runs VALUES('offline',1,1,'fixture-thread','fixture-turn','completed',1);
            COMMIT;
            PRAGMA integrity_check; PRAGMA foreign_key_check; PRAGMA user_version;
            """, writable: true)
        require(seeded == "ok\n\(priorSchema)\n", "Prior fixture incomplete")
        if continuity {
            // A local snapshot for this smoke test. No automatic migration
            // backup is expected when both releases already use schema 14.
            _ = try sql(database, "VACUUM INTO '\(snapshot.path)';", writable: true)
            snapshotID = try fileID(snapshot)
            snapshotDigest = SHA256.hash(data: try Data(contentsOf: snapshot))
            try checkSnapshot()
        }
        print("seed=v\(priorSchema) synthetic=true pending=1 completed=1 archived=1 engineering_record=1")
        return
    }
    var saved = try fm.contentsOfDirectory(at: database.deletingLastPathComponent(),
                                           includingPropertiesForKeys: nil).filter {
        $0.lastPathComponent.hasPrefix("workspace.sqlite3.pre-stage02-v\(priorSchema)-") && $0.pathExtension == "bak"
    }
    if continuity {
        require(saved.isEmpty, "Unexpected schema migration for current profile")
        try checkSnapshot()
        saved = [snapshot]
    }
    require(saved.count == 1, "Expected one durable pre-migration backup")
    _ = try fileID(saved[0])
    let query = """
        PRAGMA integrity_check; PRAGMA foreign_key_check; PRAGMA user_version;
        SELECT p.name,s.name,t.prompt,t.reply FROM projects p JOIN sessions s ON s.project=p.id
          JOIN selection a ON a.project=p.id AND a.session=s.id JOIN turns t ON t.session=s.id
          WHERE t.state='completed' AND t.request_id='answered';
        SELECT request_id,state,prompt FROM turns WHERE id=2;
        SELECT archived,revision FROM session_lifecycle WHERE session=2;
        SELECT request,phase,tree_exited FROM engineering_runs WHERE project=1 AND session=1;
        SELECT count(*) FROM turns;
        """
    let old = try sql(saved[0], query)
    let live = try sql(database, query)
    let suffix = "1|1\noffline|completed|1\n2\n"
    require(old == "ok\n\(priorSchema)\nCedar|兰花|问题|回答\npending|pending|未确认\n" + suffix, "Backup data mismatch")
    require(live == "ok\n14\nCedar|兰花|问题|回答\npending|unknown|未确认\n" + suffix, "Migrated data mismatch")
    if pass == 2 && priorSchema == 11 {
        _ = try sql(database, """
            PRAGMA foreign_keys=ON;
            BEGIN EXCLUSIVE;
            INSERT INTO project_local_resources VALUES(1,lower(hex(zeroblob(32))),lower(hex(zeroblob(32))),'');
            COMMIT;
            """, writable: true)
    }
    let extra = try sql(database, """
        SELECT version,body FROM project_context_revisions WHERE project_id=1 ORDER BY version;
        SELECT count(*) FROM google_desktop_client WHERE public_id='12345-synthetic.apps.googleusercontent.com';
        SELECT count(*) FROM sqlite_master WHERE name='project_context_approvals';
        """)
    require(extra == "1|保留\n2|接续\n1\n0\n", "Project revisions or public client setting mismatch")
    let backup = try sql(saved[0], """
        SELECT version,body FROM project_context_revisions WHERE project_id=1 ORDER BY version;
        SELECT count(*) FROM google_desktop_client WHERE public_id='12345-synthetic.apps.googleusercontent.com';
        SELECT count(*) FROM sqlite_master WHERE name IN ('local_cli_bindings','project_local_resources');
        """)
    let expectedBackup = "1|保留\n2|接续\n1\n\(priorSchema >= 12 ? 2 : 0)\n"
    require(backup == expectedBackup, "Backup does not retain the exact prior schema and project context")
    if priorSchema >= 12 {
        let selection = try sql(saved[0], "SELECT count(*) FROM project_local_resources WHERE project_id=1 AND server_id='';")
        require(selection == "1\n", "Backup lost the prior project resource")
    }
    let tables = "SELECT count(*) FROM sqlite_master WHERE type='table' AND name IN ('workflows','workflow_previews','workflow_attempts','workflow_events','human_terminal_runs');"
    let priorTables = try sql(saved[0], tables)
    let currentTables = try sql(database, tables)
    require(priorTables == (priorSchema >= 13 ? "5\n" : "0\n") && currentTables == "5\n",
            "Incorrect workflow or terminal migration")
    if priorSchema >= 13 {
        let run = "SELECT state,revision,json_extract(snapshot,'$.definition.name') FROM workflows WHERE id=1;"
        let before = try sql(saved[0], run)
        let after = try sql(database, run)
        require(before == "active|1|Review\n" && after == "paused|2|Review\n", "Original run lost or restarted")
    }
    let gate = try sql(database, """
        SELECT closed,revision FROM workflow_interlock WHERE id=1;
        SELECT count(*) FROM workflow_relay;
        SELECT count(*) FROM workflow_relay_history;
        """)
    require(gate == "0|1\n0\n0\n", "Unexpected relay or interlock state")
    let resources = try sql(database, """
        SELECT count(*) FROM project_local_resources WHERE project_id=1 AND server_id='';
        SELECT count(*) FROM local_cli_bindings;
        """)
    require(resources == "1\n0\n", "Project selection not retained or a CLI was implicitly bound")
    if continuity {
        let attempts = try sql(database, """
            SELECT count(*) FROM workflow_attempts;
            SELECT count(*) FROM workflow_previews;
            SELECT count(*) FROM human_terminal_runs;
            """)
        require(attempts == "0\n0\n0\n", "An unapproved task was created")
        print("continuity=\(pass) backup=intact workflow=paused pending=unknown turns=2 revisions=2 client_setting=1 approvals=0")
        if pass == 3 {
            // Restore only an inode-pinned database created by this process,
            // after a clean exit. The pending record must exist before reboot.
            try checkSnapshot()
            _ = try sql(database, ".restore \(snapshot.path)", writable: true)
            let restored = try sql(database, query)
            require(ownsFixture(database) && restored == old, "Offline restore did not match the original fixture")
            print("scratch_restore=verified pending=pending rerun=false")
        }
    } else {
        print("migration=\(pass) v\(priorSchema)_backup=intact recovered=unknown turns=2 revisions=2 client_setting=1 approvals=0")
    }
}

// Observe the launch from a second process without opening SQLite, starting
// a competing application or touching a real profile. Check the directory
// lease both while the candidate is running and after a normal exit.
func workspaceLeaseBusy() -> Bool? {
    guard ownsFixture(database) else { return nil }
    let dir = database.deletingLastPathComponent()
    let fd = open(dir.path, O_DIRECTORY | O_NOFOLLOW | O_RDONLY | O_CLOEXEC)
    guard fd >= 0 else { return nil }
    defer { close(fd) }
    if flock(fd, LOCK_EX | LOCK_NB) != 0 {
        return errno == EWOULDBLOCK ? true : nil
    }
    return flock(fd, LOCK_UN) == 0 ? false : nil
}

var dbID: UInt64?
var markerID: UInt64?
for pass in 1...(continuity ? 4 : migration ? 3 : 2) {
    let app = pass == 1 ? (prior ?? candidate) : candidate
    let schema = pass == 1 && prior != nil ? priorSchema : 14
    let config = NSWorkspace.OpenConfiguration()
    config.activates = false
    // A background synthetic launch must not intercept the user's clicks.
    // A WebKit menu can otherwise hold AppKit's quit request in a nested loop.
    config.hides = !installed
    config.hidesOthers = false
    config.createsNewApplicationInstance = true
    config.addsToRecentItems = false
    config.promptsUserIfNeeded = false
    var env = ["LIBRAVION_GUI_NO_PROVIDER": "1"]
    if !installed {
        env["LIBRAVION_DATA_ROOT"] = image ? "" : root.path
        env["HOME"] = scratch.path
    }
    config.environment = env
    var launched: NSRunningApplication?
    var returned = false
    NSWorkspace.shared.openApplication(at: app, configuration: config) { result, error in
        launched = result
        if let error = error as NSError? { print("LaunchServices error", error.domain, error.code) }
        returned = true
    }
    require(until(25, { returned }), "No LaunchServices response")
    guard let instance = launched, instance.bundleURL?.standardizedFileURL.path == app.path,
          instance.bundleIdentifier == id else {
        require(false, "Launch not confirmed for the selected bundle")
        break
    }
    if image {
        // Restrict observations to the verified child. No global profile lookup,
        // external root override, uninstall, provider or accessibility operation.
        let prefix = "libravion-image-\(instance.processIdentifier)-"
        let live = until(32, { instance.isTerminated || instance.isFinishedLaunching })
        if live && !instance.isTerminated { RunLoop.current.run(until: Date(timeIntervalSinceNow: 3)) }
        let dirs = try fm.contentsOfDirectory(atPath: "/private/tmp").filter { $0.hasPrefix(prefix) }
        let preview = dirs.count == 1 ? URL(fileURLWithPath: "/private/tmp/\(dirs[0])") : nil
        let isolated = preview.map { folder in
            let path = folder.appendingPathComponent(id)
            var attrs = stat()
            return lstat(folder.path, &attrs) == 0 && attrs.st_uid == geteuid() &&
                (attrs.st_mode & S_IFMT) == S_IFDIR && (attrs.st_mode & 0o777) == 0o700 &&
                fm.fileExists(atPath: path.appendingPathComponent("workspace-v1/workspace.sqlite3").path) &&
                fm.fileExists(atPath: path.appendingPathComponent(".libravion-personal").path) &&
                !fm.fileExists(atPath: path.appendingPathComponent("providers").path)
        } ?? false
        let ready = live && instance.isFinishedLaunching && !instance.isTerminated
        require(instance.terminate() && until(25, { instance.isTerminated }), "Preview exit not confirmed")
        require(ready && isolated && !fm.fileExists(atPath: root.path) &&
                !fm.fileExists(atPath: scratch.appendingPathComponent("Library/Application Support/\(id)").path),
                "Isolated preview not confirmed")
        require(preview.map { !fm.fileExists(atPath: $0.path) } == true, "Preview cleanup not confirmed")
        print("launch=\(pass) mode=image read_only=true fresh_workspace=true provider_directory=absent normal_exit=true cleanup=true")
        continue
    }
    let ready = until(32, {
        instance.isTerminated || (instance.isFinishedLaunching && fm.fileExists(atPath: database.path))
    })
    if ready && !instance.isTerminated { RunLoop.current.run(until: Date(timeIntervalSinceNow: 3)) }
    require(ready && instance.isFinishedLaunching && !instance.isTerminated, "Application did not stay ready")
    let thisDB = try fileID(database)
    require(dbID == nil || dbID == thisDB, "Workspace replaced on restart")
    dbID = thisDB
    let attrs = try fm.attributesOfItem(atPath: root.path)
    require((attrs[.posixPermissions] as? NSNumber)?.intValue == 0o700, "Unexpected root mode")
    let thisMarker = try fileID(marker)
    require(markerID == nil || thisMarker == markerID, "Personal profile replaced")
    markerID = thisMarker
    require(!fm.fileExists(atPath: root.appendingPathComponent("providers").path),
            "Unexpected provider directory")
    let probeLease = migration && !installed && pass > 1
    let wasBusy = probeLease ? workspaceLeaseBusy() : nil
    require(instance.terminate() && until(25, { instance.isTerminated }), "Normal termination not confirmed")
    if probeLease {
        require(wasBusy == true && workspaceLeaseBusy() == false, "Expected exclusive ownership until exit")
        print("lease=\(pass) process_held=true other_writer_refused=true released_on_exit=true")
    }
    let values = try sql(database, "PRAGMA quick_check; PRAGMA user_version;")
    require(values == "ok\n\(schema)\n", "Unexpected workspace schema or integrity")
    print("launch=\(pass) mode=\(args[3]) ready=true normal_exit=true stable_database=true schema=\(schema) quick_check=ok provider_directory=absent")
    if migration { try verifyMigration(pass: pass) }
}
if !installed {
    try fm.removeItem(at: scratch)
}
