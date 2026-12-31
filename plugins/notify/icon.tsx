// Google Material Symbols, Apache-2.0 ("notifications", "notifications_off"), which Pi Roam doesn't offer
// plugins, at the size and weight of its own.
const Icon = ({ path }: { readonly path: string }) => (
	<svg aria-hidden="true" fill="currentColor" height={20} viewBox="0 -960 960 960" width={20}>
		<path d={path} />
	</svg>
);

export const BellIcon = () => (
	<Icon path="M192-216v-72h48v-240q0-87 53.5-153T432-763v-53q0-20 14-34t34-14q20 0 34 14t14 34v53q85 16 138.5 82T720-528v240h48v72H192Zm288-276Zm-.21 396Q450-96 429-117.15T408-168h144q0 30-21.21 51t-51 21ZM312-288h336v-240q0-70-49-119t-119-49q-70 0-119 49t-49 119v240Z" />
);

export const BellOffIcon = () => (
	<Icon path="M192-216v-72h48v-240q0-28 6.5-54t18.5-50l54 54q-3 12-5 24.5t-2 25.5v240h222L89-733l51-51 680 680-51 51-163-163H192Zm528-109-72-72v-131q0-70-49-119t-119-49q-26 0-49.5 7.5T386-666l-52-52q22-17 46.500-28.500T432-763v-53q0-20 14-34t34-14q20 0 34 14t14 34v53q85 16 138.5 82T720-528v203ZM480-96q-30 0-51-21t-21-51h144q0 30-21 51t-51 21Z" />
);
