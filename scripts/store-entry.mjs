// The store card as a catalogue entry, to be shipped inside the package.
//
// GNOME Software looks a package up by its name in the catalogues, never in the metainfo file of an
// installed application. Until the computer downloads the repository's catalogue, which can be a day
// after the installation, the page of an installed CLeanux had no name, no logo, no licence and no
// images. This entry is there from the first moment. It carries the repository's origin, so that
// the two are one application and not two.
export function storeEntry(card, origin) {
	const component = card.slice(card.indexOf('<component'));
	const id = '<id>org.cleanux.app</id>';
	if (!component.startsWith('<component') || component.split(id).length !== 2) {
		throw new Error('The store card is not the one expected');
	}
	return [
		'<?xml version="1.0" encoding="UTF-8"?>',
		`<components version="1.0" origin="${origin}">`,
		component
			.replace(id, `${id}\n  <pkgname>cleanux</pkgname>`)
			// What is new comes from the repository: this copy would stay behind after a release.
			.replace(/\s*<releases>[\s\S]*<\/releases>/, '')
			.trimEnd(),
		'</components>',
		''
	].join('\n');
}
