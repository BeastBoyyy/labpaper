<p align="center">
  <img src="docs/banner.svg" alt="LabPaper: set a test, run the lab, mark the papers." width="100%">
</p>

<p align="center">
  <a href="https://github.com/BeastBoyyy/labpaper/actions/workflows/test.yml"><img alt="tests" src="https://github.com/BeastBoyyy/labpaper/actions/workflows/test.yml/badge.svg"></a>
  <img alt="Cloudflare Pages" src="https://img.shields.io/badge/runs%20on-Cloudflare%20Pages-051daa?logo=cloudflare&logoColor=white">
  <img alt="D1" src="https://img.shields.io/badge/database-D1%20(SQLite)-051daa">
  <img alt="no build step" src="https://img.shields.io/badge/build%20step-none-051daa">
  <img alt="dependencies" src="https://img.shields.io/badge/runtime%20deps-0-051daa">
</p>

<p align="center">
  <b>LabPaper</b> runs class tests in a school computer lab.<br>
  The teacher builds a question bank, opens a test and watches every PC on one live board.<br>
  Students write their papers in fullscreen. MCQs mark themselves, and written answers wait for the teacher.
</p>

<p align="center">
  <a href="#-a-tour">Tour</a> ·
  <a href="#-how-it-works">How it works</a> ·
  <a href="#-a-test-from-start-to-finish">Test day</a> ·
  <a href="#-free-tier-budget">Budget</a> ·
  <a href="#-run-it-yourself">Run it</a> ·
  <a href="#-tests-and-ci">Tests</a> ·
  <a href="#-honest-limits">Limits</a>
</p>

---

## ✦ A tour

<table>
  <tr>
    <td width="50%"><img src="docs/screens/dashboard.webp" alt="Teacher dashboard"><br><sub><b>Dashboard.</b> Live and upcoming tests, class averages, papers still to mark.</sub></td>
    <td width="50%"><img src="docs/screens/live-board.webp" alt="Live test board"><br><sub><b>Live board.</b> A big join code for the projector. Students who are waiting, writing or submitted, warnings and time left, refreshed every 3 s.</sub></td>
  </tr>
  <tr>
    <td><img src="docs/screens/student-paper.webp" alt="Student rules screen"><br><sub><b>Student page.</b> Five plain steps on a 1366×768 lab screen: log in, join, read the rules, write, submit.</sub></td>
    <td><img src="docs/screens/marking.webp" alt="Marking a paper"><br><sub><b>Marking.</b> Each paper is shown exactly as the student saw it. The AI can suggest marks for written answers, and the teacher has the final say.</sub></td>
  </tr>
  <tr>
    <td><img src="docs/screens/question-bank.webp" alt="Question bank"><br><sub><b>Question bank.</b> Type questions in, read them from a photo or PDF, import an Excel sheet or draft them with AI. Templates give every student different numbers.</sub></td>
    <td><img src="docs/screens/classes.webp" alt="Classes grouped by teacher"><br><sub><b>Admin view.</b> Classes are grouped in a folder per teacher, and a class can move between teachers.</sub></td>
  </tr>
  <tr>
    <td><img src="docs/screens/class.webp" alt="A class roster"><br><sub><b>Class roster.</b> Student IDs, secret codes, seat plan and printable login slips.</sub></td>
    <td><img src="docs/screens/student-login.webp" alt="Student login"><br><sub><b>Student login.</b> Two codes from a paper slip. There are no emails and no passwords to forget.</sub></td>
  </tr>
</table>

<sub>All names in the screenshots are invented demo data.</sub>

## ✦ What it does

| | For the teacher | For the student |
|---|---|---|
| **Before** | Classes from a pasted list, printable login slips, a question bank (typed, photo or PDF, Excel, AI-drafted), collections of past papers, scheduled tests | One login slip with two codes |
| **During** | A live board, admitting students one by one or all at once, extra time per student or for everyone, unlocking, submitting for a student, a retake | Fullscreen paper, shuffled questions and options, autosave every 10 s, a local backup in the browser, hold-to-submit |
| **After** | Auto-marked MCQs, AI-suggested marks for written answers, a marks book per class, printable answer sheets, copying a test | The score, if the teacher chose to show it |
| **No internet** | An offline pack on a USB stick, with each paper encrypted by the student's code and a PIN. Answers are uploaded afterwards. | The same paper, opened from the stick |

## ✦ How it works

The whole app is one Cloudflare Pages project: static files, one Pages Function holding the API, and a D1 database. There is no build step, no framework and no server to patch.

```mermaid
%%{init: {'theme':'base','themeVariables':{'primaryColor':'#eef3ff','primaryTextColor':'#0b1a66','primaryBorderColor':'#051daa','lineColor':'#6f86d6','secondaryColor':'#eef3ff','tertiaryColor':'#f7f9ff','textColor':'#0b1a66','edgeLabelBackground':'#eef3ff','clusterBkg':'#f4f7ff','clusterBorder':'#8fb0ff','fontFamily':'Inter, Segoe UI, sans-serif'}}}%%
flowchart LR
    subgraph Lab["🏫 Computer lab"]
        S1["🖥️ Student PCs<br/><sub>index.html</sub>"]
        T1["👩‍🏫 Teacher PC + projector<br/><sub>teacher.html</sub>"]
    end
    subgraph CF["☁️ Cloudflare (free tier)"]
        P["Pages<br/><sub>static files</sub>"]
        F["Pages Function<br/><sub>functions/api/[[path]].js</sub>"]
        D[("D1 · SQLite<br/><sub>classes · questions · tests · attempts</sub>")]
        AI["Workers AI<br/><sub>Llama 3.3 70B · Llama 4 Scout</sub>"]
    end
    S1 -- "join · save every 10 s · submit" --> F
    T1 -- "board every 3 s · admit · mark" --> F
    S1 & T1 -. "HTML / CSS / JS" .-> P
    F <--> D
    F -. "draft questions · read photos · suggest marks" .-> AI
    classDef core fill:#051daa,stroke:#8fb0ff,color:#ffffff
    class F,D core
```

<details>
<summary><b>Where things live</b></summary>

```text
functions/
  [code].js            ctlab.pages.dev/48213 → student page with the code filled in
  api/[[path]].js      the whole API: router, auth, exams, marking, AI
lib/password.js        PBKDF2-SHA256 (WebCrypto), shared by the API and the admin script
migrations/            D1 schema, 0001 → 0009
public/
  index.html           student page (deliberately light: no GSAP, no ASCII background)
  teacher.html         teacher app shell
  teacher-dash.js      dashboard, classes, teachers, profile
  teacher-exams.js     question bank, collections, tests, live board, marking
  ui.js · app.js       shared helpers, hold-to-confirm buttons, ASCII background
  motion.js            GSAP motion layer (teacher pages only)
  offline.html         offline pack template for the USB stick
  slips.html           printable login slips
  sheets.html          printable answer sheets
  vendor/gsap.js       GSAP 3.13, self-hosted
scripts/               admin account, test suites, load test, perf
```

</details>

### The data, in one picture

```mermaid
%%{init: {'theme':'base','er':{'minEntityWidth':170,'entityPadding':24},'themeVariables':{'primaryColor':'#eef3ff','primaryTextColor':'#0b1a66','primaryBorderColor':'#051daa','lineColor':'#051daa'}}}%%
erDiagram
    TEACHERS ||--o{ CLASSES : teaches
    TEACHERS ||--o{ QUESTIONS : writes
    TEACHERS ||--o{ COLLECTIONS : keeps
    COLLECTIONS }o--o{ QUESTIONS : groups
    CLASSES ||--o{ STUDENTS : has
    CLASSES ||--o{ TESTS : sits
    TESTS ||--o{ ATTEMPTS : "one per student"
    STUDENTS ||--o{ ATTEMPTS : writes
    ATTEMPTS {
        json paper "frozen copy of each question as given"
        json answers
        json marks
        int strikes
        json events "joined, left fullscreen, submitted"
    }
```

Each paper is **frozen when it is handed out**. The attempt stores its own copy of every question's text, options, answer key and marks. If a question is edited mid-test, or a year later, old papers still review and re-mark exactly as the students saw them.

## ✦ A test, from start to finish

```mermaid
%%{init: {'theme':'base','themeVariables':{'actorBkg':'#051daa','actorTextColor':'#ffffff','actorBorder':'#8fb0ff','signalColor':'#4a5fb5','signalTextColor':'#0b1a66','noteBkgColor':'#eef3ff','noteBorderColor':'#8fb0ff','noteTextColor':'#0b1a66','activationBkgColor':'#dfe7ff','fontFamily':'Inter, Segoe UI, sans-serif'}}}%%
sequenceDiagram
    autonumber
    actor T as Teacher
    participant API as LabPaper API
    actor S as Student
    T->>API: Open test
    API-->>T: 5-digit code, shown on the projector
    S->>API: Log in with slip + join with code
    API-->>T: Board shows "waiting"
    T->>API: Admit (one or all)
    S->>API: Fetch paper
    Note over API: Paper is drawn from the pool, shuffled<br/>and frozen into the attempt. Timer starts.
    loop every 10 seconds
        S->>API: Save answers
    end
    S--)API: Left fullscreen → warning
    API-->>T: Warning appears on the board
    S->>API: Hold to submit
    Note over API: One conditional UPDATE: the answers<br/>that are stored are the ones that get marked
    API-->>S: Score (if shown)
    T->>API: Mark written answers
```

### Life of one paper

```mermaid
%%{init: {'theme':'base','themeVariables':{'primaryColor':'#eef3ff','primaryTextColor':'#0b1a66','primaryBorderColor':'#051daa','lineColor':'#6f86d6','fontFamily':'Inter, Segoe UI, sans-serif'}}}%%
stateDiagram-v2
    [*] --> waiting: student joins
    waiting --> writing: teacher admits
    writing --> locked: page reloaded / closed
    locked --> writing: teacher unlocks
    writing --> submitted: student holds Submit
    writing --> submitted: time is up (+15 s grace)
    writing --> submitted: warning limit reached
    locked --> submitted: time is up
    submitted --> [*]: retake (paper deleted, student joins again)
    classDef done fill:#051daa,stroke:#8fb0ff,color:#ffffff
    class submitted done
```

A reload **locks** the paper so a student can't reload to slip out of fullscreen. Nothing typed is lost, because answers are saved to the server every 10 s and to the browser's local storage on every keystroke. When the teacher unlocks the paper, the student carries on where they stopped.

## ✦ Free-tier budget

LabPaper runs on Cloudflare's free plan. The limit that matters is **100,000 Function requests a day**. One 40-minute test with 40 students costs about this much:

```mermaid
%%{init: {'theme':'base','themeVariables':{'pie1':'#051daa','pie2':'#2f4fe0','pie3':'#5b7cff','pie4':'#8098ff','pieTitleTextSize':'16px','pieSectionTextColor':'#ffffff','pieLegendTextColor':'#7f95e0','pieTitleTextColor':'#7f95e0','pieStrokeColor':'#ffffff','fontFamily':'Inter, Segoe UI, sans-serif'}}}%%
pie showData
    title Requests for one test (40 students × 40 min)
    "Autosaves (40 × every 10 s)" : 9600
    "Teacher's live board (every 3 s)" : 800
    "Log in, join, paper, submit" : 160
    "Status checks and the rest" : 140
```

```mermaid
%%{init: {'theme':'base','themeVariables':{'xyChart':{'plotColorPalette':'#051daa, #ff9f43','backgroundColor':'transparent','xAxisLineColor':'#7f95e0','yAxisLineColor':'#7f95e0','xAxisTickColor':'#7f95e0','yAxisTickColor':'#7f95e0','titleColor':'#7f95e0','xAxisLabelColor':'#7f95e0','yAxisLabelColor':'#7f95e0','xAxisTitleColor':'#7f95e0','yAxisTitleColor':'#7f95e0'}}}}%%
xychart-beta
    title "Tests per day vs the 100k daily request limit"
    x-axis "tests in one day" [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]
    y-axis "requests (thousands)" 0 --> 110
    bar [10.7, 21.4, 32.1, 42.8, 53.5, 64.2, 74.9, 85.6, 96.3, 107]
    line [100, 100, 100, 100, 100, 100, 100, 100, 100, 100]
```

**About 9 full-size tests a day** fit in the free plan. The 10th goes over, and the API then answers with errors until the limit resets at midnight UTC. A school that needs more can take the $5/month Workers Paid plan, which covers 10 M requests. The other easy lever is saving every 20 s instead of 10 s, which roughly doubles the number of tests per day.

## ✦ Run it yourself

You need **Node 22+** and a free **Cloudflare account**.

```bash
git clone https://github.com/BeastBoyyy/labpaper && cd labpaper
npm ci
```

<details open>
<summary><b>Local, no account needed</b></summary>

Workers AI needs a Cloudflare account. To run locally without one, comment out the `[ai]` block in `wrangler.toml`. The AI buttons then answer *"AI is not switched on for this site"* and everything else works.

```bash
npx wrangler d1 migrations apply ctest-db --local
npm run admin -- --local          # asks for an admin username + password
npm run dev                       # → http://127.0.0.1:8788
```

</details>

<details>
<summary><b>Deploy to Cloudflare</b></summary>

```bash
npx wrangler login
npx wrangler d1 create ctest-db                  # paste the new database_id into wrangler.toml
npx wrangler pages project create ctlab --production-branch main
npm run db:migrate                               # applies migrations/ to the remote D1
npm run admin                                    # creates the first (owner) account remotely
npm run deploy
```

Workers AI has no key; the `[ai]` binding in `wrangler.toml` is all it needs. Its free allowance is 10,000 neurons a day, which is plenty for drafting questions and suggesting marks.

</details>

<details>
<summary><b>Lockdown browser (optional)</b></summary>

LabPaper works in a normal browser. Students who leave fullscreen or switch window get a warning, and the teacher sees each one. For a stricter lab, a test can require **Safe Exam Browser**, which locks the PC into the test until it reaches `/seb-quit.html`. LabPaper recognises Safe Exam Browser by its user agent; see [Honest limits](#-honest-limits).

</details>

## ✦ Tests and CI

Every push runs [`.github/workflows/test.yml`](.github/workflows/test.yml). It builds a local copy of the site with its own D1 database, without a Cloudflare account and without touching the live site, then runs the suites below.

| Suite | What it proves |
|---|---|
| `check` | Password hashing and the question-template maths |
| `smoke` | One full test from login to marks |
| `signup` | Teacher sign-up rules and admin approval |
| `collections` | Collections, picking from them, edits and deletes |
| `integrity` | Frozen papers survive edits. Two submits at once store the marked answers. Six simultaneous warnings all count. Timed-out papers appear everywhere. A class can't move mid-test. Teachers who own collections can be deleted. |
| `audit` | 240 access checks: every route × every role × someone else's data |
| `load` | 40 students joining, saving and submitting at once, with no errors |

```bash
npm test                                                     # quick unit checks
SKIP_AI=1 node scripts/integrity.mjs http://127.0.0.1:8788 <admin> <password>
```

The API suites refuse to run against anything other than `localhost` unless `LIVE=1` is set, so a mistyped URL can't fill a real school's database with test teachers.

## ✦ Security model

| | |
|---|---|
| **Passwords** | PBKDF2-SHA256, 100k iterations, random salt per password. An account locks for a while after 5 wrong passwords. |
| **Sessions** | Random 256-bit tokens in `HttpOnly; Secure; SameSite=Strict` cookies. Teachers get 8 hours. Expired sessions are pruned on each login. |
| **Access** | Every query is scoped to the teacher who owns the data, and `audit` checks that every route keeps it that way. |
| **Student codes** | Short codes printed on slips, so a teacher can read one out and reissue it. They are stored as given, so they can be printed again. |
| **Seat lock** | Optional per test. Each student may only write on the PC set as their seat, and anyone on another PC needs the teacher's OK. |

## ✦ Honest limits

LabPaper is built for a teacher standing in the room, not for a high-stakes exam with nobody watching.

- **The anti-cheat is client-side.** Fullscreen, tab-switch and copy/paste detection run in the student's browser, so a determined student with developer tools can get round them. That is why the student page says *"your teacher sees each time you leave it"*, not *"you can't leave"*. The teacher in the room is the real control.
- **Safe Exam Browser is detected by user agent**, which can be faked. Checking SEB's Config Key header is the upgrade if a school needs it.
- **About 9 tests a day** on the free plan (see [Free-tier budget](#-free-tier-budget)).
- **One file holds the API.** It is about 1,700 lines and easy to search, but it is a candidate for splitting into modules.
- **No item analysis yet.** There is no per-question difficulty or discrimination report. Papers are stored whole, as JSON, inside each attempt.
- **Backups are D1's own:** Time Travel can restore to any minute in the last 7 days on the free plan (30 days on paid). There is no export to a second place.

## ✦ Credits

- **[GSAP](https://gsap.com)** 3.13 (ScrollTrigger, SplitText), self-hosted in `public/vendor/` under the [GSAP Standard License](https://gsap.com/standard-license). GSAP is free for this kind of use, but it is not MIT-licensed, so check the license before reusing it elsewhere.
- **Workers AI:** Meta Llama 3.3 70B (text) and Llama 4 Scout (reading photos), under the Llama community licenses.
- Fonts from Google Fonts.

<p align="center"><sub>Made for a school computer lab · runs on Cloudflare's free tier</sub></p>
