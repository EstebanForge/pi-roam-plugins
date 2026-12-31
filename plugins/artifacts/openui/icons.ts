// The icons a drawing can show: lucide's most used, and those the library falls back to. `make.ts` bundles only these,
// not all of lucide (700 KB); a name not here draws the library's fallback icon.
export const ICONS = `
accessibility activity alarm-clock alert-circle alert-triangle archive arrow-down arrow-down-right arrow-left arrow-right
arrow-up arrow-up-right at-sign award baby badge-check ban bar-chart bar-chart-2 battery bed bell bike book book-open
bookmark bot box brain briefcase bug building building-2 cake calculator calendar calendar-check calendar-days camera car
cat chart-bar chart-column chart-line chart-pie check check-check chevron-down chevron-left chevron-right chevron-up
circle circle-alert circle-check circle-dot circle-help circle-x clipboard clipboard-check clipboard-list clock cloud
cloud-rain cloud-sun code coffee cog coins compass cooking-pot copy cpu credit-card crown database dollar-sign download
dumbbell edit euro external-link eye eye-off file file-code file-text files film filter flag flame flask-conical folder
folder-open gamepad gamepad-2 gauge gift git-branch git-commit git-merge git-pull-request github globe graduation-cap
grid hammer hand hard-drive hash headphones heart heart-pulse help-circle history home hourglass house image inbox info
key keyboard lamp languages laptop layers layout layout-dashboard leaf library lightbulb link list list-checks
list-todo loader lock log-in log-out mail map map-pin medal megaphone message-circle message-square mic microscope minus
monitor moon mountain mouse-pointer move music navigation package palette paperclip pause pen pencil percent phone
pie-chart piggy-bank pin plane play plug plus pocket power printer puzzle quote receipt recycle refresh-cw repeat rocket
rotate-ccw route ruler save scale scissors search send server settings share share-2 shield shield-check ship
shopping-bag shopping-cart shuffle sigma smartphone smile snowflake sparkles speaker square star sticky-note stop-circle
sun sunrise sunset table tag target terminal test-tube thermometer thumbs-down thumbs-up timer toggle-left train trash
trash-2 tree-pine trending-down trending-up triangle triangle-alert trophy truck tv type umbrella undo unlock upload
user user-check user-plus users utensils video volume-2 wallet wand-sparkles watch waves wifi wind wrench x x-circle zap
zoom-in zoom-out
`
	.trim()
	.split(/\s+/);
