//! Three reproducible, synthetic jobs through the real workflow commands.
//! No discovery, installed client, login, user profile or provider network.
//! Codex turns are synthetic ledger fixtures. The sole ACP program is the
//! existing protocol fixture. Its ACK proves transport only. A second offline
//! program checks the selected material before the simulated human accepts.
use super::*;
use crate::native::Registry;
use sha2::{Digest, Sha256};
use std::cell::RefCell;
use std::fs;
use std::io::Write;
use std::path::PathBuf;
use std::process::{Command as Child, Stdio};
use std::sync::{Arc, Mutex};

const DS: &str = "deepseek-harness";
const AGY: &str = "antigravity";
const REASON: &str = "只有摘要，未交付约定的可复验产物。";

fn node() -> Result<PathBuf> {
    Ok(
        std::env::split_paths(&std::env::var_os("PATH").ok_or("PATH")?)
            .map(|p| p.join(if cfg!(windows) { "node.exe" } else { "node" }))
            .find(|p| p.is_file())
            .ok_or("Node required for synthetic ACP")?,
    )
}

fn example(root: &Path, operation: &str, domain: &str, input: Option<Value>) -> Result<Value> {
    let base = Path::new(env!("CARGO_MANIFEST_DIR"));
    let mut cmd = Child::new(node()?);
    match operation {
        "observe" => {
            cmd.arg(base.join("../harness/workflow-observe.mjs"));
        }
        "input" | "verify" => {
            cmd.arg(base.join("../harness/workflow-verify.mjs"))
                .arg(operation);
        }
        "reply" => {
            cmd.arg(base.join("tests/workflow-productivity-replies.mjs"));
        }
        "review" => {
            cmd.arg(base.join("../harness/workflow-review.mjs"));
        }
        _ => return Err("unknown fixture".into()),
    }
    let mut child = cmd
        .arg(domain)
        .current_dir(root)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()?;
    if let Some(data) = input {
        child
            .stdin
            .take()
            .ok_or("missing verifier pipe")?
            .write_all(&serde_json::to_vec(&data)?)?;
    }
    let output = child.wait_with_output()?;
    if !output.status.success() {
        return Err(format!("{domain} {operation} failed").into());
    }
    Ok(serde_json::from_slice(&output.stdout)?)
}

struct Lab<'a> {
    observations: &'a RefCell<Vec<Value>>,
    core: Core,
    host: Host,
}

impl<'a> Lab<'a> {
    fn open(root: &Path, observations: &'a RefCell<Vec<Value>>) -> Result<Self> {
        let host = Host::new(root.join("preview")).with_test_peer(
            node()?,
            Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/native-preview-peer.mjs"),
            "normal",
        );
        let registry = Registry {
            codex: None,
            connection: None,
            catalog_epoch: 0,
            #[cfg(target_os = "macos")]
            mac_pin: None,
            #[cfg(target_os = "macos")]
            mac_generation: 0,
        };
        let core = Core {
            control: Default::default(),
            db: Mutex::new(Store::open(&root.join("tasks.sqlite3"))?),
            registry: Arc::new(Mutex::new(registry)),
            cwd: root.join("workspace-v1/runtime"),
            data_root: root.into(),
            updates: crate::updates::test_service(),
        };
        Ok(Self {
            core,
            host,
            observations,
        })
    }

    fn request(&self, project: i64, cmd: Value) -> Result<Value> {
        let db = self.core.db()?;
        let operation = cmd["op"].as_str().unwrap_or("?").to_owned();
        let reply = execute(
            &db,
            Some(&self.host),
            project,
            serde_json::from_value(cmd.clone())?,
            now_ms()?,
        )
        .map_err(|e| format!("{operation} on project {project}: {e}"))?;
        if std::env::var("LIBRAVION_EXPORT_SYNTHETIC_PRODUCTS").as_deref() == Ok("1") {
            self.observations
                .borrow_mut()
                .push(json!({"project":project,"cmd":cmd,"reply":reply}));
        }
        Ok(reply)
    }

    fn send(&self, cmd: Value) -> Result<Value> {
        self.request(1, cmd)
    }
    fn read(&self) -> Result<Value> {
        self.send(json!({"op":"read","id":1}))
    }
    fn control(&self, f: &Value, action: &str) -> Result<Value> {
        self.send(json!({"op":"control","flow":key(f),"action":action}))
    }
    fn act(&self, f: &Value, id: &str, action: &str, text: &str) -> Result<Value> {
        self.send(
            json!({"op":"node","flow":key(f),"nodeId":id,"action":action,
            "text":text,"evidence":[],"agent":(action=="assign").then_some("codex")}),
        )
    }

    fn acp(&self, command: Value) -> Result<Value> {
        Ok(self
            .host
            .handle_checked(&self.core, serde_json::from_value(command)?, |_| {})?)
    }

    fn connect(&self, peer: &str) -> Result<()> {
        self.acp(json!({"op":"connect","agent":peer}))?;
        Ok(())
    }

    // Exercise admission, the generated prompt, destination and settlement.
    // Only the reply in the local turn row is supplied by the test fixture.
    fn simulated(&self, flow: &Value, index: usize, domain: &str) -> Result<Value> {
        let id = flow["nodes"][index]["id"].as_str().ok_or("node")?;
        let (session, request) = match id {
            "plan" => (1, REQUEST),
            "produce" => (3, OTHER),
            "deliver" => (4, "3a398126-2a40-4795-9c14-bb9c2d1b4132"),
            _ => return Err("not a simulated producer".into()),
        };
        let p = self.send(
            json!({"op":"preview","nodeId":id,"sessionId":session.to_string(),"flow":key(flow),
            "target":{"model":"offline","runtimeId":"run","effort":null,"catalogEpoch":7}}),
        )?;
        let prompt = p["prompt"].as_str().ok_or("synthetic prompt")?;
        if id == "deliver" {
            // Only the explicit conclusion and selected quotes leave this
            // human gate. The local verification records stay in the project.
            for item in flow["nodes"][6]["localFiles"].as_array().ok_or("local files")? {
                assert!(!prompt.contains(item["name"].as_str().unwrap()));
                assert!(!prompt.contains(item["sha256"].as_str().unwrap()));
            }
        }
        let mut b = binding(flow, id, &p)?;
        if p["reviewInputs"] == true {
            b.reviewed_inputs = Some(b.digest.clone());
        }
        let mut gate = Admission::new(&self.core, b).with_sources(&self.host);
        gate.admit(Send {
            agent: Provider::Codex,
            session: &session.to_string(),
            request,
            prompt,
            stamp: &hash(("run", 7, "offline", Option::<String>::None))?,
            destination: Destination {
                runtime_id: "run".into(),
                catalog_epoch: Some(7),
                model: "offline".into(),
                effort: None,
            },
        })?;
        let text = example(
            &self.core.data_root.join("products"),
            "reply",
            domain,
            Some(json!(prompt)),
        )?;
        let answer = text.as_str().ok_or("test answer")?;
        {
            let st = self.core.db()?;
            gate.before_codex_turn(&st)?;
            inject_at(&st, session, request, prompt, Some(answer), now_ms()?)?;
        }
        gate.finish(Some(&self.host), false)?;
        let submitted = self.read()?;
        assert_eq!(submitted["nodes"][index]["state"], "submitted");
        assert_eq!(submitted["nodes"][index]["result"], answer);
        self.act(&submitted, id, "accept", answer)
    }

    fn transport(
        &self,
        f: &Value,
        index: usize,
        peer: &str,
        domain: &str,
    ) -> Result<(Value, Value)> {
        let node_id = f["nodes"][index]["id"].as_str().ok_or("node")?;
        let current = self.acp(json!({"op":"newInProject","agent":peer,"projectId":1}))?;
        let id = current["createdSessionId"]
            .as_str()
            .ok_or("missing ACP session")?;
        let session = current["sessions"]
            .as_array()
            .ok_or("sessions")?
            .iter()
            .find(|s| s["id"] == id && s["agent"] == peer && s["projectId"] == 1)
            .ok_or("wrong session")?;
        let agent = &current["agents"][peer];
        if peer == "dsh" {
            assert_eq!(session["flashSelected"], true);
        }
        let p = self.send(json!({"op":"preview","nodeId":node_id,"sessionId":id,"flow":key(f),
            "target":{"model":session["model"],"effort":session["effort"],"catalogEpoch":null,"runtimeId":agent["runtime"]}}))?;
        let prompt = p["prompt"].as_str().ok_or("missing prompt")?;
        assert!(!prompt.contains("INCOMPLETE_LOCAL"));
        if node_id == "review" {
            assert_eq!(p["reviewInputs"], true);
            assert!(prompt.contains("人工选定交接") && prompt.contains("sha256"));
            for excluded in [
                "PRODUCER_LOCAL",
                "SCOPE_LOCAL",
                "CORRECTION_LOCAL",
                "PLAN_LOCAL",
            ] {
                assert!(!prompt.contains(excluded));
            }
        }
        let mut ticket = binding(f, node_id, &p)?;
        if p["reviewInputs"] == true {
            ticket.reviewed_inputs = Some(ticket.digest.clone());
        }
        let mut gate = Admission::new(&self.core, ticket).with_sources(&self.host);
        let op = serde_json::from_value(json!({"op":"send","agent":peer,"id":id,"text":prompt,
            "request":agent["next"],"selection":{"model":session["model"],"effort":session["effort"]}}))?;
        let mut committed = false;
        let sent = self.host.handle_admitted_checked(
            &self.core,
            op,
            |event| committed |= event["kind"] == "committed",
            Some(&mut gate),
        );
        let not_sent = sent.as_ref().is_ok_and(|v| v["notSent"].is_object());
        if not_sent || sent.is_err() || !committed {
            gate.finish(Some(&self.host), not_sent)?;
            return Err(format!(
                "fixture {peer} {node_id}: {}",
                sent.err().unwrap_or_else(|| "no commit".into())
            )
            .into());
        }
        // The durable ACP reply exists, but its workflow checkpoint is missing.
        // Reopen the store to exercise the original request's UNKNOWN lock.
        if peer == "dsh" {
            drop(gate);
            return Ok((self.read()?, agent["next"].clone()));
        }
        gate.finish(Some(&self.host), false)?;
        let submitted = self.read()?;
        let run = &submitted["nodes"][index];
        assert_eq!(run["state"], "submitted", "{node_id}: {}", run["detail"]);
        assert_eq!(run["execution"]["attemptOutcome"], "done");
        assert_eq!(run["decision"]["kind"], "pending");
        assert_eq!(run["sessionId"], id);
        assert_eq!(run["result"], "Agy OK");
        // Only run the independent computation once its exact message has
        // reached the local peer. A transport ACK alone cannot pass this step.
        let review = example(&self.core.data_root, "review", domain, Some(json!(prompt)))?;
        assert_eq!(review["promptDigest"], digest(prompt));
        let proof: String = self.core.db()?.0.query_row(
            "SELECT proof FROM workflow_attempts WHERE flow=1 AND project=1
                AND node='review' AND attempt=1 AND request=? AND outcome='done' AND settled IS NOT NULL",
            [run["requestId"].as_str().ok_or("review request")?],
            |row| row.get(0),
        )?;
        assert_eq!(proof, dispatch::hash(prompt)?);
        let reviewed = self.act(&submitted, node_id, "accept", "Agy OK")?;
        Ok((reviewed, review))
    }

    fn begin(&self, entry: &Value, domain: &str) -> Result<Value> {
        self.core.db()?.0.execute_batch(
            "INSERT INTO projects VALUES(1,'Trial'),(2,'Reuse');
            INSERT INTO sessions VALUES(1,1,'First',NULL),(2,2,'Second',NULL),(3,1,'Produce',NULL),(4,1,'Deliver',NULL);
            UPDATE selection SET project=1,session=1 WHERE id=1;",
        )?;
        let mut proposal = self.send(json!({"op":"proposeProductivity","goal":entry["goal"]}))?;
        assert_eq!(proposal["domain"], domain);
        let def = &mut proposal["definition"];
        for (index, agent) in [(1, "codex"), (3, DS), (5, AGY), (7, "codex")] {
            def["nodes"][index]["agent"] = json!(agent);
        }
        def["nodes"][5]["acceptance"] =
            json!("合成 ACP 只确认收到材料。须另取独立复算程序的结论并与产物逐项核对。");
        // One additional turn is explicitly allowed for the rejected attempt.
        def["policy"]["maxAgentTurns"] = json!(5);
        let budget = self.send(json!({"op":"projectBudget"}))?;
        self.send(json!({"op":"setBudget","stamp":budget["stamp"],
            "change":{"kind":"limit","maxAgentTurns":5,"parallel":1}}))?;
        let draft = self.send(json!({"op":"save","definition":def}))?;
        assert_eq!(draft["id"], 1);
        let flow = self.control(&draft, "start")?;
        let flow = self.act(
            &flow,
            "scope",
            "complete",
            &format!("{} SCOPE_LOCAL", entry["scope"].as_str().unwrap()),
        )?;
        fs::create_dir(self.core.data_root.join("products"))?;
        let flow = self.simulated(&flow, 1, domain)?;
        assert!(flow["nodes"][1]["result"]
            .as_str()
            .unwrap()
            .ends_with("PLAN_LOCAL"));
        let flow = self.send(
            json!({"op":"handoff","flow":key(&flow),"nodeId":"brief","sourceId":"plan",
            "excerpt":entry["plan"],"evidence":[]}),
        )?;
        self.connect("dsh")?;
        let (running, request) = self.transport(&flow, 3, "dsh", domain)?;
        assert_eq!(running["nodes"][3]["state"], "running");
        Ok(json!({"plan":flow["nodes"][1],"request":request}))
    }

    fn recover(&self, plan: &Value) -> Result<Value> {
        let held = self.read()?;
        assert_eq!(held["state"], "unknown");
        assert_eq!(held["nodes"][1], plan["plan"]);
        assert_eq!(held["nodes"][3]["allowed"], json!(["reconcile"]));
        assert_eq!(held["nodes"][3]["requestId"], plan["request"]);
        assert_eq!(held["projectBudget"]["usedAgentTurns"], 2);
        assert_eq!(held["projectBudget"]["unknown"], 1);
        for op in ["assign", "retry"] {
            assert!(self.act(&held, "produce", op, "").is_err());
        }
        assert!(self.control(&held, "resume").is_err());
        {
            let store = self.core.db()?;
            // Without the ACP book even explicit reconciliation must wait.
            let no_book = send(
                &store,
                json!({"op":"node","action":"reconcile","nodeId":"produce","flow":key(&held),
               "text":"","evidence":[],"agent":null}),
                now_ms()?,
            )?;
            assert_eq!(no_book, held);
        }
        let paused = self.act(&held, "produce", "reconcile", "")?;
        assert_eq!(paused["state"], "paused");
        assert_eq!(paused["nodes"][3]["result"], "Hello world");
        let flow = self.control(&paused, "resume")?;
        // The space shows the resumed task, then reads it once when opening
        // the rejection card and again at the human's explicit confirmation.
        let opened = self.read()?;
        let checked = self.read()?;
        assert_eq!(key(&flow), key(&opened));
        assert_eq!(key(&opened), key(&checked));
        let failed = self.act(&checked, "produce", "reject", REASON)?;
        assert_eq!(failed["nodes"][3]["execution"]["attemptOutcome"], "done");
        assert_eq!(failed["nodes"][3]["decision"]["kind"], "rejected");
        let changed = self.act(
            &failed,
            "produce",
            "correct",
            "CORRECTION_LOCAL 补齐可复验产物。",
        )?;
        let changed = self.act(&changed, "produce", "assign", "")?;
        let changed = self.act(&changed, "produce", "retry", "")?;
        assert_eq!(changed["state"], "paused");
        assert!(self.control(&paused, "resume").is_err());
        self.control(&changed, "resume")
    }
}

fn digest(text: &str) -> String {
    Sha256::digest(text.as_bytes())
        .iter()
        .map(|v| format!("{v:02x}"))
        .collect()
}

fn artifact(root: &Path, name: &str) -> Result<String> {
    if name.is_empty()
        || name.starts_with('.')
        || !name
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'-'))
    {
        return Err("unexpected fixture name".into());
    }
    let workspace = root.join("products").canonicalize()?;
    let file = workspace.join(name);
    if !workspace.starts_with(root.canonicalize()?)
        || file.canonicalize()? != file
        || !file.is_file()
        || file.metadata()?.len() > 16384
    {
        return Err("invalid fixture artifact".into());
    }
    Ok(fs::read_to_string(file)?)
}

impl Lab<'_> {
    fn complete(
        &self,
        root: &Path,
        domain: &str,
        entry: &Value,
        ready: &Value,
    ) -> Result<(Value, Value)> {
        let f = self.simulated(ready, 3, domain)?;
        assert_eq!(f["nodes"][3]["attempt"], 2);
        assert_eq!(f["nodes"][1], ready["nodes"][1]);
        assert_eq!(f["nodes"][3]["execution"]["attemptOutcome"], "done");
        let mut files = json!({});
        let mut items = vec![];
        for name in entry["files"].as_array().ok_or("files")? {
            let name = name.as_str().ok_or("artifact name")?;
            let text = artifact(root, name)?;
            assert!(!text.is_empty() && text.chars().count() <= 1000);
            items.push(
                json!({"name":name,"bytes":text.len(),"sha256":digest(&text),"excerpt":text}),
            );
            files[name] = json!(text);
        }
        let mut material = json!({"acceptance":entry["acceptance"],"files":items});
        if let Some(diff) = files["change.diff"].as_str() {
            material["diff"] = json!(diff.trim_end());
        }
        let selection = json!({"op":"handoff","flow":key(&f),"nodeId":"share","sourceId":"produce",
            "excerpt":entry["claim"],"evidence":["worktree:synthetic"],"material":material});
        let mut wrong = selection.clone();
        wrong["excerpt"] = json!("此句并非已验收的原文");
        assert!(self.send(wrong).is_err());
        let shared = self.send(selection)?;
        assert_eq!(shared["nodes"][4]["handoff"]["sourceAttempt"], 2);
        assert_eq!(shared["nodes"][4]["handoff"]["material"], material);
        let paused = self.control(&shared, "pause")?;
        assert!(!paused["nodes"][5]["allowed"]
            .as_array()
            .unwrap()
            .contains(&json!("dispatch")));
        assert!(self.act(&paused, "accept", "approve", "跳过验证").is_err());
        let resumed = self.control(&paused, "resume")?;
        self.connect(AGY)?;
        let (reviewed, review) = self.transport(&resumed, 5, AGY, domain)?;
        assert_ne!(
            reviewed["nodes"][3]["execution"]["instanceId"],
            reviewed["nodes"][5]["execution"]["instanceId"]
        );
        let raw = serde_json::to_string_pretty(&review)? + "\n";
        let work = root.join("verification");
        fs::create_dir(&work)?;
        let verification = example(
            &work,
            "verify",
            domain,
            Some(json!({"files":files,"review":review})),
        )?;
        files["review.json"] = json!(raw);
        files["verification.json"] = json!(serde_json::to_string_pretty(&verification)? + "\n");
        let local: Vec<_> = ["review.json", "verification.json"]
            .iter()
            .map(|name| {
                let text = files[*name].as_str().unwrap();
                json!({"name":name,"bytes":text.len(),"sha256":digest(text)})
            })
            .collect();
        // Quote the accepted producer. The synthetic review transport
        // replied only with an ACK. Do not cite that as a review finding.
        let citations = json!([{"sourceId":"produce","sourceAttempt":2,"excerpt":entry["claim"]}]);
        let verified = self.send(json!({"op":"node","flow":key(&reviewed),"nodeId":"verify",
            "action":"complete","text":verification["handover"],"agent":null,"evidence":[],
            "citations":citations, "localFiles":local}))?;
        assert_eq!(verified["nodes"][6]["citations"], citations);
        assert_eq!(verified["nodes"][6]["localFiles"], json!(local));
        let delivered = self.simulated(&verified, 7, domain)?;
        files["delivery.md"] = json!(artifact(root, "delivery.md")?);
        assert!(files["delivery.md"]
            .as_str()
            .unwrap()
            .contains(verification["summary"].as_str().unwrap()));
        assert!(!files.to_string().contains("_LOCAL"));
        assert!(self
            .send(json!({"op":"methods","action":{"kind":"prepare","flow":key(&delivered)}}))
            .is_err());
        let approved = self.act(
            &delivered,
            "accept",
            "approve",
            "已核对文件、复算和限制，仅限本次合成样本。",
        )?;
        assert_eq!(approved["state"], "done");
        assert_eq!(approved["projectBudget"]["usedAgentTurns"], 5);
        assert_eq!(approved["projectBudget"]["outstanding"], 0);
        assert_eq!(approved["projectBudget"]["unknown"], 0);
        let published=self.send(json!({"op":"publish","flow":key(&approved),"nodeId":"produce","excerpt":entry["claim"]}))?;
        assert_eq!(published["nodes"][3]["publicationCount"], 1);
        Ok((published, files))
    }

    // Link the approved excerpt to a different saved task in the same
    // project. Inspect it with the original budget exhausted. No new send,
    // worker session or permission is needed for provenance.
    fn inspect_excerpt(&self, source: &Value, entry: &Value) -> Result<()> {
        let page = self.send(json!({"op":"projectNotes","query":"","offset":0}))?;
        let items = page["items"].as_array().ok_or("missing notes")?;
        assert_eq!(items.len(), 1);
        let note = &items[0];
        let published = &source["nodes"][3]["publicationSummary"]["items"][0];
        assert_eq!(note["id"], published["entryId"]);
        assert_eq!(note["version"], published["version"]);
        assert_eq!(note["body"], entry["claim"]);
        let mut inspect = spec("inspect", "agent", &[]);
        inspect["agent"] = json!(AGY);
        inspect["links"] = json!([]);
        inspect["projectNotes"] = json!([{
            "id":note["id"],"version":note["version"],"stamp":note["stamp"],"mode":"full"
        }]);
        let mut definition = graph(vec![inspect]);
        definition["policy"]["maxAgentTurns"] = json!(0);
        let draft = self.send(json!({"op":"save","definition":definition}))?;
        assert_ne!(draft["id"], source["id"]);
        assert_eq!(draft["projectBudget"]["usedAgentTurns"], 5);
        assert_eq!(draft["usedAgentTurns"], 0);
        let receipt =
            self.send(json!({"op":"inputSources","flow":key(&draft),"nodeId":"inspect"}))?;
        assert_eq!(
            receipt["items"],
            json!([{"id":note["id"],"version":note["version"],"mode":"full",
            "sources":[{"entryId":note["id"],"version":note["version"],"flowId":source["id"],
                "nodeId":"produce","attempt":2}]}])
        );
        assert_eq!(self.read()?, *source);
        Ok(())
    }

    fn reuse(&self, completed: &Value, entry: &Value, domain: &str) -> Result<Value> {
        let method =
            |project, action: Value| self.request(project, json!({"op":"methods","action":action}));
        let preview = method(1, json!({"kind":"prepare","flow":key(completed)}))?;
        let offered = method(
            1,
            json!({"kind":"share","flow":key(completed),"stamp":preview["stamp"],
            "selected":["evidence","handoff","audit","approval"],"constellation":{"edition":1,"scope":domain}}),
        )?;
        assert_eq!(offered["constellation"], true);
        self.core
            .db()?
            .0
            .execute("UPDATE selection SET project=2,session=2 WHERE id=1", [])?;
        assert!(self.request(2, json!({"op":"read","id":1})).is_err());
        let lookup = || method(2, json!({"kind":"library","offset":0}));
        let items = lookup()?;
        let origin = &items["items"][0]["origin"];
        assert!(items["items"][0].get("source").is_none());
        let applied = method(
            2,
            json!({"kind":"apply","origin":origin,"goal":"在接收项目中独立复验",
            "acceptance":"核对新输入和本地证据","input":null,
            "parameters":[{"step":0,"text":"本项目的新输入"},
                {"step":3,"text":"只用接收项目的样本","acceptance":"保留复验步骤"},
                {"step":5,"acceptance":"独立核对新结果"}]}),
        )?;
        let draft = self.request(
            2,
            json!({"op":"save","definition":applied["definition"],"origin":origin}),
        )?;
        assert_eq!(draft["state"], "draft");
        assert_eq!(draft["events"][0]["methodOrigin"], *origin);
        assert_eq!(draft["definition"]["policy"]["maxAgentTurns"], 0);
        assert_eq!(draft["usedAgentTurns"], 0);
        assert_eq!(
            draft["definition"]["nodes"][3]["outputs"],
            completed["definition"]["nodes"][3]["outputs"]
        );
        let nodes = draft["definition"]["nodes"].as_array().unwrap();
        for (index, n) in nodes.iter().enumerate() {
            assert!(n["agent"].is_null() && n["fallback"].is_null());
            assert_eq!(
                n["context"],
                match index {
                    0 => "本项目的新输入",
                    3 => "只用接收项目的样本",
                    _ => "",
                }
            );
        }
        assert_eq!(nodes[3]["acceptance"], "保留复验步骤");
        assert_eq!(nodes[5]["acceptance"], "独立核对新结果");
        assert_eq!(nodes[8]["acceptance"], "核对新输入和本地证据");
        for value in [&items, &applied, &draft] {
            let data = value.to_string();
            for private in [
                "_LOCAL",
                REQUEST,
                entry["goal"].as_str().unwrap(),
                entry["claim"].as_str().unwrap(),
                "review.json",
                "verification.json",
                "localFiles",
                "worktree:synthetic",
                REASON,
            ] {
                assert!(
                    !data.contains(private),
                    "cross-project disclosure: {private}"
                );
            }
        }
        assert_eq!(lookup()?["items"][0]["history"][0]["id"], draft["id"]);
        self.core
            .db()?
            .0
            .execute("UPDATE selection SET project=1,session=1 WHERE id=1", [])?;
        Ok(
            json!({"edition":origin["edition"],"state":draft["state"],"nodes":draft["nodes"].as_array().unwrap().len(),
            "turns":draft["usedAgentTurns"]}),
        )
    }
}

fn scenario(domain: &str) -> Result<()> {
    let dir = tempfile::Builder::new()
        .prefix("libravion-product-")
        .tempdir()?;
    let root = dir.path();
    let entry = example(root, "input", domain, None)?;
    let observations = RefCell::new(vec![]);
    let lab = Lab::open(root, &observations)?;
    let plan = lab.begin(&entry, domain)?;
    assert!(lab.host.close());
    drop(lab);

    let lab = Lab::open(root, &observations)?;
    let held = lab.read()?;
    let ready = lab.recover(&plan)?;
    let (completed, files) = lab.complete(root, domain, &entry, &ready)?;
    assert!(lab.host.close());
    drop(lab);

    let lab = Lab::open(root, &observations)?;
    let reopened = lab.read()?;
    assert_eq!(reopened, completed, "cold read must preserve approved work");
    assert!(lab.control(&reopened, "resume").is_err());
    assert!(lab.act(&reopened, "produce", "retry", "").is_err());
    let events = reopened["events"].as_array().unwrap();
    assert_eq!(
        events
            .iter()
            .filter(|e| e["rejectionReason"] == REASON)
            .count(),
        1
    );
    let local: Vec<_> = events.iter().filter(|e| e.get("localFiles").is_some()).collect();
    assert_eq!(local.len(), 1);
    assert_eq!(local[0]["nodeId"], "verify");
    assert_eq!(local[0]["attempt"], 1);
    assert_eq!(local[0]["localFiles"], reopened["nodes"][6]["localFiles"]);
    let reuse = lab.reuse(&reopened, &entry, domain)?;
    lab.inspect_excerpt(&reopened, &entry)?;
    let store = lab.core.db()?;
    assert_eq!(
        store
            .0
            .query_row("PRAGMA integrity_check", [], |r| r.get::<_, String>(0))?,
        "ok"
    );
    let mut q = store.0.prepare(
        "SELECT node,attempt,agent,outcome,request FROM workflow_attempts
        WHERE project=1 AND flow=1 AND settled IS NOT NULL ORDER BY started,node,attempt",
    )?;
    let attempts = q
        .query_map([], |r| {
            Ok(
                json!({"node":r.get::<_,String>(0)?,"attempt":r.get::<_,u8>(1)?,
        "agent":r.get::<_,String>(2)?,"outcome":r.get::<_,String>(3)?,
        "requestDigest":digest(&r.get::<_,String>(4)?)}),
            )
        })?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    assert_eq!(attempts.len(), 5);
    assert_eq!(
        attempts
            .iter()
            .map(|a| a["requestDigest"].as_str())
            .collect::<std::collections::HashSet<_>>()
            .len(),
        5
    );
    assert_eq!(attempts.iter().filter(|a| a["node"] == "plan").count(), 1);
    assert_eq!(
        attempts.iter().filter(|a| a["node"] == "produce").count(),
        2
    );
    assert!(attempts.iter().all(|a| a["outcome"] == "done"));
    assert_eq!(
        store
            .0
            .query_row("SELECT count(*) FROM workflow_attempts", [], |r| r
                .get::<_, u32>(0))?,
        5
    );
    assert!(lab.host.close());
    if std::env::var("LIBRAVION_EXPORT_SYNTHETIC_PRODUCTS").as_deref() == Ok("1") {
        // Pass the synthetic checkpoints and independently collected files to the UI checks.
        // No raw command, prompt or observation goes into the export.
        let projected = example(
            root,
            "observe",
            domain,
            Some(json!({"checkpoints":observations.take(),"artifacts":files})),
        )?;
        // Only whitelisted local example outputs and stripped test receipts
        // leave the disposable workspace. No sessions, prompts or database.
        let quotes = &reopened["nodes"][6]["citations"];
        assert_eq!(quotes, &json!([{"sourceId":"produce","sourceAttempt":2,"excerpt":entry["claim"]}]));
        let citation = &quotes[0];
        // Use the actual ledger revision of each transition. Several events
        // can share a save and a timestamp never identifies a decision.
        let mut versions = store.0.prepare(
            "SELECT seq, revision FROM workflow_events WHERE flow=? ORDER BY seq",
        )?;
        let versions = versions
            .query_map([reopened["id"].as_i64().ok_or("flow")?], |r| {
                Ok((r.get::<_, i64>(0)?, r.get::<_, i64>(1)?))
            })?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        assert_eq!(versions.len(), events.len());
        let trace: Vec<_> = events
            .iter()
            .zip(versions)
            .map(|(e, (seq, revision))| {
                assert_eq!(e["seq"], seq);
                let mut event = json!({
                    "seq":seq, "revision":revision, "agent":e["agent"],
                    "node":e["nodeId"], "attempt":e["attempt"],
                    "state":e["state"], "label":e["label"],
                    "requestDigest":e["requestId"].as_str().map(digest),
                    "accepted":e["accepted"], "rejectionReason":e["rejectionReason"],
                });
                if let Some(files) = e.get("localFiles") {
                    event["localFiles"] = files.clone();
                }
                event
            })
            .collect();
        let review: Value = serde_json::from_str(files["review.json"].as_str().ok_or("review")?)?;
        let reviewer = attempts.iter().find(|a| a["node"] == "review").ok_or("review attempt")?;
        assert!(!serde_json::to_string(&trace)?.contains("_LOCAL"));
        let receipt = json!({"synthetic":true,
          "boundaries":{"codex":"synthetic turn rows","acp":"local DSH and Antigravity fixture acknowledgements",
            "review":"separate offline computation","human":"simulated","liveProviderRequests":0},
          "review":{"requestDigest":reviewer["requestDigest"],"promptDigest":review["promptDigest"]},
          "verificationCitations":[{"sourceId":citation["sourceId"],"sourceAttempt":citation["sourceAttempt"],
            "excerptDigest":digest(citation["excerpt"].as_str().ok_or("citation")?)}],
          "projection":projected, "trace":trace, "recovery":{"state":held["state"],"unknown":held["projectBudget"]["unknown"],
            "allowed":held["nodes"][3]["allowed"],"requestDigest":digest(held["nodes"][3]["requestId"].as_str().unwrap()),
            "resumed":ready["state"],"reassigned":ready["definition"]["nodes"][3]["agent"]},"case":domain,"goal":entry["goal"],"plan":entry["plan"],
          "scope":entry["scope"],"acceptance":entry["acceptance"],"attempts":attempts,"revision":reopened["revision"],
          "state":reopened["state"],"reuse":reuse,"rejectionReason":events.iter().find_map(|e| e["rejectionReason"].as_str()),"events":events.len(),
          "coldReopens":2,"publicationCount":reopened["nodes"][3]["publicationCount"],
          "usedAgentTurns":reopened["usedAgentTurns"],"outstanding":reopened["projectBudget"]["outstanding"],
          "handoff":reopened["nodes"][4]["handoff"]["material"]["files"].as_array().unwrap().iter().map(|f|
            json!({"name":f["name"],"bytes":f["bytes"],"sha256":f["sha256"]})).collect::<Vec<_>>()});
        println!(
            "\nPRODUCTIVITY_RESULT {}",
            json!({"receipt":receipt,"files":files})
        );
    }
    Ok(())
}

#[test]
fn software_delivery() -> Result<()> {
    scenario("software")
}
#[test]
fn empirical_delivery() -> Result<()> {
    scenario("empirical")
}
#[test]
fn research_delivery() -> Result<()> {
    scenario("research")
}
