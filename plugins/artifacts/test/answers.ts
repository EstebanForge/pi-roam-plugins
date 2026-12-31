// What the tests have the model say.
/** Answers as a model writes them, one of each kind. */
export const ANSWERS: readonly string[] = [
	`Use SQLite. You have one writer and one machine, so a server would only add work.

\`\`\`openui-lang
root = Col([options, Ask(["When would I need Postgres?"])])
options = Choices(["Setup", "Backup", "Writers"], [lite, pg])
lite = Choice("SQLite", "My pick", ["None", "Copy one file", "One at a time"], "database")
pg = Choice("Postgres", "When you outgrow one machine", ["A server to run", "A scheduled dump", "Many"], "server")
\`\`\``,
	`I can start once you have settled two things.

\`\`\`openui-lang
root = Col([form])
$format = "csv"
$refunds = false
$note = ""
form = Form([kind, Checkbox($refunds, "With refunds"), TextArea($note, "Anything else"), Row([Button("Build the export"), Button("You decide", null, "outline")], 2)])
kind = RadioGroup($format, [{value: "csv", label: "CSV", description: "Opens in a spreadsheet"}, {value: "pdf", label: "PDF", description: "Ready to print"}], "File format", "cards")
\`\`\``,
	`Search costs the most, and it doubled on Thursday.

\`\`\`openui-lang
root = Col([chart, totals])
chart = Chart("bar", days, "day", ["Search", "Images"], null, true)
totals = Grid([Card([Caption("Search"), Title(@Format(@Sum(days.Search), "currency"), "lg")]), Card([Caption("Images"), Title(@Format(@Sum(days.Images), "currency"), "lg")])], 2, 140)
days = [{day: "Mon", Search: 3.1, Images: 1.2}, {day: "Tue", Search: 2.9, Images: 1.1}, {day: "Wed", Search: 3.4, Images: 0.9}, {day: "Thu", Search: 7.2, Images: 1.4}, {day: "Fri", Search: 6.8, Images: 1.3}]
\`\`\``,
	`The export works on every size I tried. Old exports are still kept, which is for you to decide.

\`\`\`openui-lang
root = Col([facts, next])
facts = Grid([tests, speed, old], 3, 150)
tests = Card([Caption("Tests"), Title("24", "xl"), Badge("All pass", "success")])
speed = Card([Caption("10,000 orders"), Title("1.2 s", "xl"), Badge("Was 9 s", "info")])
old = Card([Caption("Old exports"), Title("Open", "xl"), Badge("Kept for now", "warning")])
next = Ask(["Delete exports after 30 days", "Keep them all", "Show what changed"])
\`\`\``,
	`Fix the wake-up time first. The rest gets easier once it holds.

\`\`\`openui-lang
root = Col([ideas, Ask(["I wake up at night", "I can't fall asleep"])])
ideas = List([a, b, c], "none")
a = ListItem("Start here", "Get up at the same time every day, weekends too.")
b = ListItem("Afternoon", "Have the last coffee eight hours before bed.")
c = ListItem("Evening", "Dim the lights for the last half hour.")
\`\`\``,
	`At five seats it is $75 a month. Move the slider to see where your $300 budget ends.

\`\`\`openui-lang
root = Col([tool])
$seats = 5
$got = []
tool = Card([Slider($seats, 1, 30, 1, "Seats at $15 a month"), Text("Monthly " + @Format($seats * 15, "currency", 0) + ", yearly " + @Format($seats * 180, "currency", 0)), advice, todo, copy])
advice = Badge($seats * 15 > 300 ? "Over budget by $" + ($seats * 15 - 300) : "Within budget", $seats * 15 > 300 ? "danger" : "success")
todo = Pressable([Row([Icon(@Includes($got, "Ask") ? "circle-check" : "circle", "sm"), Text("Ask finance", "sm", null, null, false, @Includes($got, "Ask"))], 2)], @Set($got, @Toggle($got, "Ask")), false, 2)
copy = Button("Copy it", @CopyToClipboard(@Plural($seats, "seat")), "outline")
\`\`\``,
	`Three steps, about a day of work. Change what you like, and I start when you send it.

\`\`\`openui-lang
root = Col([plan])
$store = true
$search = true
$import = true
$other = ""
plan = Form([Checkbox($store, "Store bookmarks in SQLite"), Checkbox($search, "Add full-text search"), Checkbox($import, "Import from Chrome"), TextArea($other, "Do differently", "Anything you want changed", 2), Row([Button("Start on this"), Button("Explain the steps first", null, "outline")], 2)])
\`\`\``,
];
