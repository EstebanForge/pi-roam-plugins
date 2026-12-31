// Every part a drawing has, by kind: what `look.test.ts` draws to be looked at, and measures.
export const controls = `root = Col([btns, form, tool])
btns = Row([Button("Build the export"), Button("You decide", null, "outline"), Button("Later", null, "ghost"), Button("Delete all", null, "solid", "danger"), IconButton("plus", @Set($seats, $seats + 1), "More")], 2, null, null, true)
$name = ""
$note = ""
$project = null
$day = null
$orders = true
$often = "Every day"
$format = "csv"
$seats = 12
$tab = "Week"
$left = 90
form = Form([Input($name, "Name", "text", "Anything", {required: true}), TextArea($note, "Note", "In your own words", 2), Select($project, ["Plugins", "Tutor"], "Project", "Pick one"), DatePicker($day, "Day"), Checkbox($orders, "Orders"), RadioGroup($often, ["Every day", "Every week"], "How often"), RadioGroup($often, ["Every day", "Every week"], "As pills", "pills"), RadioGroup($format, [{value: "csv", label: "CSV", description: "Opens in a spreadsheet"}, {value: "pdf", label: "PDF", description: "Ready to print"}], "Format", "cards"), Button("Send")])
tool = Card([SegmentedControl($tab, ["Week", "Month"]), Slider($seats, 1, 30, 1, "Seats"), Timer($left, "Tea")])`;
export const containers = `root = Col([Title("What changed", "lg"), facts, choices, tbl, list, steps, Quote("Fewer edges.", "The look"), code, Math("E = mc^2"), pop, cards, flash, draw, Markdown("Some **bold** words and a [link](https://pi.dev).\\n\\n- one\\n- two"), Divider(), Ask(["Show the diff", "Commit it"])])
facts = Grid([Card([Caption("Tests"), Title("24", "xl"), Badge("All pass", "success")]), Card([Caption("A title that goes on for quite a while in one card"), Title("A value that is long too", "xl"), Badge("Kept for now", "warning")])], 2, 150)
choices = Choices(["Setup", "Backup"], [Choice("SQLite", "My pick", ["None", "Copy a file"], "database"), Choice("Postgres", "When you outgrow it", ["A server", "A dump"], "server")], "For the orders that wait at night: Use")
tbl = Table(["Browser", "Before", "After", "State"], [["Safari", "48 ms", 0, Badge("ok", "success")], ["Chrome", "16 ms", 0, Badge("ok", "success")], ["Firefox", "20 ms", 1, Badge("slow", "warning")]])
list = List([ListItem("Export button", "On the Orders page"), ListItem("Rows as they are read", "Memory stays flat")], "number")
steps = List([ListItem("Find the colours", "In every file.", "9:00"), ListItem("Move them", "Into variables.", "9:30")], "number", true)
code = Code("const open = true;\\nrun(open);", "ts")
pop = Row([Text("What it means"), Popover([Icon("info", "sm")], "A word or two.")], 1)
cards = Carousel([Card([Title("One", "md")]), Card([Title("Two", "md")]), Card([Title("Three", "md")])], 200)
flash = Flashcard("What is 7 × 8?", "56", "Tap")
draw = Svg([Rect(20, 20, 60, 40, "surface", "ink", 2), Line(80, 40, 140, 40, "info", 2), Polygon("148,40 138,35 138,45", "info"), Rect(150, 20, 60, 40, "surface", "ink", 2), SvgText("Page", 50, 78, 11, "muted", "middle"), SvgText("Server", 180, 78, 11, "muted", "middle")], "0 0 240 90", "The page asks the server")`;
export const charts = `root = Col([bar, line, area, donut, scat])
days = [{day: "Mon", Search: 3.1, Images: 1.2}, {day: "Tue", Search: 2.9, Images: 1.1}, {day: "Wed", Search: 3.4, Images: 0.9}, {day: "Thu", Search: 7.2, Images: 1.4}]
bar = Chart("bar", days, "day", ["Search", "Images"], null, true)
line = Chart("line", days, "day", ["Search", "Images"])
area = Chart("area", days, "day", ["Search"])
donut = Chart("donut", [{who: "Main", part: 31}, {who: "Sub", part: 10}, {who: "Other", part: 5}], "who", ["part"], "percent")
scat = Chart("scatter", [{size: 1, time: 2}, {size: 2, time: 4}, {size: 3, time: 3}], "size", ["time"])`;
