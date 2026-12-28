/**
 * The sentences written by the Rust side, in Italian.
 *
 * The backend and the privileged helper answer in English: their words also go to the audit
 * trail, and a helper that runs as root has no business knowing about languages. They are
 * recognised here by their shape instead. One that is not in the list is shown as it arrived:
 * the English original is better than a guess, and much better than nothing.
 *
 * A placeholder captures what varies. `{n}` is a count, `{bytes}` a size in bytes, and one whose
 * name starts with `cause` is itself a sentence, translated in its turn; `{causes}` is a list of
 * them, each after the name it is about. Any other is copied.
 * A pair of translations is the one for one and the one for many, chosen by `{n}`.
 */

import { formatBytes } from '../format';
import { locale, number } from './index.svelte';

type Entry = [english: string, italian: string | [one: string, many: string]];

/** Read from the top: the longer sentence comes before the one it contains. */
export const BACKEND: Entry[] = [
	// A few words of its own first: the outcome of a job, with what was left out of it.
	['{cause}. {n} item(s) were refused: not part of the last scan.', ['{cause}. {n} elemento rifiutato: non era nell’ultima analisi.', '{cause}. {n} elementi rifiutati: non erano nell’ultima analisi.']],
	['{cause}. {n} item(s) were refused.', ['{cause}. {n} elemento rifiutato.', '{cause}. {n} elementi rifiutati.']],
	['stopped after {n} file(s), freeing {bytes} bytes. {cause}', ['interrotto dopo {n} file, {bytes} liberati. {cause}', 'interrotto dopo {n} file, {bytes} liberati. {cause}']],
	['Deleted {n} file(s), freeing {bytes} bytes', ['{n} file eliminato, {bytes} liberati', '{n} file eliminati, {bytes} liberati']],
	['Deleted {n} item(s), freeing {bytes} bytes', ['{n} elemento eliminato, {bytes} liberati', '{n} elementi eliminati, {bytes} liberati']],
	['nothing was deleted: every item was outside your home directory, on another drive, outside the scanned folder, or no longer there', 'non è stato eliminato nulla: gli elementi scelti erano fuori dalla tua cartella personale o da quella analizzata, su un altro disco, o non c’erano più'],
	['nothing was deleted: none of the selected items are part of this category\'s last scan — scan again before deleting', 'non è stato eliminato nulla: gli elementi scelti non sono nell’ultima analisi — ripetila prima di eliminare'],
	['nothing was deleted', 'non è stato eliminato nulla'],
	['no files were deleted', 'nessun file è stato eliminato'],

	// Docker: what was removed, and what became of a stack.
	['{cause} {n} failed: {causes}', ['{cause} {n} non riuscito: {causes}', '{cause} {n} non riusciti: {causes}']],
	['{cause} {n} item(s) were refused because they were not in the last scan.', ['{cause} {n} elemento rifiutato perché non era nell’ultima analisi.', '{cause} {n} elementi rifiutati perché non erano nell’ultima analisi.']],
	['Removed {n} item(s), freeing {bytes} bytes, plus {more} whose size the daemon never reported.', ['{n} elemento rimosso, {bytes} liberati, più {more} di dimensione sconosciuta.', '{n} elementi rimossi, {bytes} liberati, più {more} di dimensione sconosciuta.']],
	['Removed {n} item(s), freeing {bytes} bytes.', ['{n} elemento rimosso, {bytes} liberati.', '{n} elementi rimossi, {bytes} liberati.']],
	['nothing was removed: none of those items were in the last scan. Scan again so the sizes on screen are the ones being deleted.', 'non è stato rimosso nulla: gli elementi scelti non erano nell’ultima analisi. Ripetila per avere le dimensioni giuste.'],
	['nothing was removed — {causes}', 'non è stato rimosso nulla — {causes}'],
	['nothing was selected', 'non hai selezionato nulla'],
	['Build cache pruned, freeing {bytes} bytes.', 'Cache delle build svuotata, {bytes} liberati.'],
	['Containers outside a stack: {cause}', 'Container senza stack: {cause}'],
	['Stack {name}: {cause}', 'Stack {name}: {cause}'],
	['nothing to do — all {n} container(s) were already started.', ['niente da fare — il container era già avviato.', 'niente da fare — tutti i {n} container erano già avviati.']],
	['nothing to do — all {n} container(s) were already stopped.', ['niente da fare — il container era già fermo.', 'niente da fare — tutti i {n} container erano già fermi.']],
	['nothing to do — all {n} container(s) were already restarted.', ['niente da fare — il container era già riavviato.', 'niente da fare — tutti i {n} container erano già riavviati.']],
	['{n} container(s) started, {more} already started.', ['{n} container avviato, {more} già avviati.', '{n} container avviati, {more} già avviati.']],
	['{n} container(s) stopped, {more} already stopped.', ['{n} container fermato, {more} già fermi.', '{n} container fermati, {more} già fermi.']],
	['{n} container(s) restarted, {more} already restarted.', ['{n} container riavviato, {more} già riavviati.', '{n} container riavviati, {more} già riavviati.']],
	['{n} container(s) started.', ['{n} container avviato.', '{n} container avviati.']],
	['{n} container(s) stopped.', ['{n} container fermato.', '{n} container fermati.']],
	['{n} container(s) restarted.', ['{n} container riavviato.', '{n} container riavviati.']],
	['the preview for this stack is gone — preview again before confirming', 'l’anteprima di questo stack non c’è più — riaprila prima di confermare'],
	['this confirmation no longer matches the preview it came from — preview again', 'l’anteprima è cambiata — riaprila prima di confermare'],
	['{key} is no longer set on this container — it was probably recreated since the list was read', '{key} non c’è più in questo container — forse è stato ricreato nel frattempo'],
	['already following {n} containers — close one before opening another', ['hai già aperto i log di {n} container — chiudili prima di aprirne altri', 'hai già aperto i log di {n} container — chiudine uno prima di aprirne altri']],
	['no containers are in the stack "{name}" any more — refresh to see what is actually running', 'lo stack «{name}» non ha più container — aggiorna l’elenco'],
	['no containers outside a stack any more — refresh to see what is actually running', 'non ci sono più container senza stack — aggiorna l’elenco'],
	['no longer exists — it was removed since the preview', 'non esiste più — è stato rimosso nel frattempo'],
	['This daemon speaks API {version}, older than the {needed} this tab needs to report CPU and memory correctly. Containers are listed; live figures are not shown.', 'Questa versione di Docker è troppo vecchia per leggere CPU e memoria: usa l’API {version}, serve la {needed}. Vedi i container, ma non i consumi.'],
	['Container {id} started.', 'Container {id} avviato.'],
	['Container {id} stopped.', 'Container {id} fermato.'],
	['Container {id} restarted.', 'Container {id} riavviato.'],
	['Container {id} removed.', 'Container {id} rimosso.'],
	['the stream registry is unavailable', 'i dati in tempo reale non sono disponibili'],
	['Docker is installed but its daemon is not running.', 'Docker è installato ma non è avviato.'],
	['No Docker socket on this machine.', 'Docker non risulta attivo: manca il suo socket.'],
	['Your user cannot open the Docker socket. Adding yourself to the `docker` group grants access — note that this is equivalent to root on this machine, because a container can mount the whole filesystem. Run it yourself if you want that:', 'Il tuo utente non ha accesso a Docker. Puoi aggiungerti al gruppo `docker`, ma equivale a essere root: un container può montare tutto il filesystem. Se ti va bene, esegui:'],
	['the daemon refused (HTTP {code}): {cause}', 'Docker ha rifiutato (HTTP {code}): {cause}'],
	['not a valid Docker identifier: {id}', 'identificativo Docker non valido: {id}'],
	['no Docker socket at {path}', 'nessun socket di Docker in {path}'],
	['permission denied opening {path}', 'permesso negato per {path}'],
	['nothing is listening on {path}', 'nessun servizio in ascolto su {path}'],
	['unreadable response: {detail}', 'risposta illeggibile: {detail}'],
	['response exceeded the {size} byte limit and was not read', 'risposta ignorata: superava il limite di {size} byte'],
	['the daemon answered HTTP {code}', 'Docker ha risposto con HTTP {code}'],
	['[a {size} byte log frame was skipped: too large to display]', '[blocco di log di {size} byte saltato: troppo grande]'],

	// How Docker says since when.
	['Up {cause} (healthy)', 'Attivo da {cause} (in salute)'],
	['Up {cause} (unhealthy)', 'Attivo da {cause} (non in salute)'],
	['Up {cause} (health: starting)', 'Attivo da {cause} (controllo in avvio)'],
	['Up {cause} (Paused)', 'Attivo da {cause} (in pausa)'],
	['Up {cause}', 'Attivo da {cause}'],
	['Exited ({code}) {cause}', 'Terminato ({code}) {cause}'],
	['Restarting ({code}) {cause}', 'In riavvio ({code}) {cause}'],
	['Removal In Progress', 'Rimozione in corso'],
	['Created', 'Creato'],
	['Dead', 'Bloccato'],
	['{cause}, healthy', '{cause}, in salute'],
	['{cause}, unhealthy', '{cause}, non in salute'],
	['{cause}, health: starting', '{cause}, controllo in avvio'],
	['{cause} ago', '{cause} fa'],
	['Less than a second', 'meno di un secondo'],
	['{n} second', '{n} secondo'],
	['{n} seconds', ['{n} secondo', '{n} secondi']],
	['About a minute', 'circa un minuto'],
	['{n} minutes', ['{n} minuto', '{n} minuti']],
	['About an hour', 'circa un’ora'],
	['{n} hours', ['{n} ora', '{n} ore']],
	['{n} days', ['{n} giorno', '{n} giorni']],
	['{n} weeks', ['{n} settimana', '{n} settimane']],
	['{n} months', ['{n} mese', '{n} mesi']],
	['{n} years', ['{n} anno', '{n} anni']],

	// Packages, snaps and Flatpak.
	['{cause}. snap refused 1 revision: {list}', '{cause}. snap ha rifiutato 1 revisione: {list}'],
	['{cause}. snap refused {n} revisions: {list}', ['{cause}. snap ha rifiutato {n} revisione: {list}', '{cause}. snap ha rifiutato {n} revisioni: {list}']],
	['{cause}. snap refused 1 snap: {list}', '{cause}. snap ha rifiutato 1 snap: {list}'],
	['{cause}. snap refused {n} snaps: {list}', ['{cause}. snap ha rifiutato {n} snap: {list}', '{cause}. snap ha rifiutato {n} snap: {list}']],
	['Removed 1 revision: {list}', 'Rimossa 1 revisione: {list}'],
	['Removed {n} revisions: {list}', ['Rimossa {n} revisione: {list}', 'Rimosse {n} revisioni: {list}']],
	['Removed 1 runtime: {list}', 'Rimosso 1 runtime: {list}'],
	['Removed {n} runtimes: {list}', ['Rimosso {n} runtime: {list}', 'Rimossi {n} runtime: {list}']],
	['Purged 1 package: {list}', 'Eliminata la configurazione di 1 pacchetto: {list}'],
	['Purged {n} packages: {list}', ['Eliminata la configurazione di {n} pacchetto: {list}', 'Eliminate le configurazioni di {n} pacchetti: {list}']],
	['Upgraded 1 package: {list}', 'Aggiornato 1 pacchetto: {list}'],
	['Upgraded {n} packages: {list}', ['Aggiornato {n} pacchetto: {list}', 'Aggiornati {n} pacchetti: {list}']],
	['The new version is ready. Restart when you like to start using it.', 'La nuova versione è pronta. Riavvia quando vuoi per usarla.'],
	['The system is already up to date.', 'Il sistema è già aggiornato.'],
	['could not read rpm-ostree\'s answer: {cause}', 'impossibile leggere la risposta di rpm-ostree: {cause}'],
	['rpm-ostree did not say which system is running', 'rpm-ostree non ha detto quale sistema è in uso'],
	// Homebrew.
	['Homebrew’s index was refreshed.', 'L’indice di Homebrew è aggiornato.'],
	['Homebrew has finished updating.', 'Homebrew ha finito di aggiornare.'],
	['Homebrew is not installed on this system', 'Homebrew non è installato'],
	['CLeanux cannot update itself through Homebrew. Run brew upgrade in a terminal.', 'CLeanux non può aggiornarsi da solo con Homebrew. Usa brew upgrade nel terminale.'],
	['CLeanux cannot uninstall itself through Homebrew. Run brew uninstall in a terminal.', 'CLeanux non può disinstallarsi da solo con Homebrew. Usa brew uninstall nel terminale.'],
	['Homebrew would do something this version cannot show: {line}', 'Homebrew farebbe qualcosa che questa versione di CLeanux non sa mostrare: {line}'],
	['Homebrew did not say where its cache is', 'Homebrew non ha detto dov’è la sua cache'],
	['there is more to clean than was shown: {path}', 'c’è altro da pulire oltre a quello mostrato: {path}'],
	['cannot read Homebrew\'s plan: {line}', 'impossibile leggere cosa farebbe Homebrew: {line}'],
	['there is nothing to upgrade any more', 'non c’è più niente da aggiornare'],
	['the upgrade is no longer what was shown: {name} {version}', 'l’aggiornamento non è più quello mostrato: {name} {version}'],
	['{name} would now be built from source', '{name} ora andrebbe compilato su questo computer'],
	['no package was named', 'nessun pacchetto indicato'],
	['cannot read Homebrew\'s list of packages: {cause}', 'impossibile leggere l’elenco dei pacchetti di Homebrew: {cause}'],
	['cannot read Homebrew\'s list of updates: {cause}', 'impossibile leggere gli aggiornamenti di Homebrew: {cause}'],
	['{name} is not installed', '{name} non è installato'],
	['{name} has changed since it was shown', '{name} è cambiato nel frattempo'],
	['{name} is pinned', '{name} è bloccato alla sua versione'],
	['{name} is needed by {names}', '{name} serve a {names}'],
	['not a Homebrew package name: {name}', 'non è il nome di un pacchetto Homebrew: {name}'],
	['cannot tell which user this is: {cause}', 'impossibile capire quale utente sei: {cause}'],
	['Homebrew is never run as root', 'Homebrew non va mai avviato come root'],
	['Homebrew has not answered after {n} minutes and may still be working', 'Homebrew non risponde da {n} minuti e potrebbe essere ancora al lavoro'],
	['Homebrew could not download what it needs', 'Homebrew non riesce a scaricare quello che gli serve'],
	['Homebrew stopped with {status}', 'Homebrew si è fermato: {status}'],
	['Homebrew failed: {detail}', 'Homebrew non ci è riuscito: {detail}'],
	['Refreshed 1 snap: {list}', 'Aggiornato 1 snap: {list}'],
	['Refreshed {n} snaps: {list}', ['Aggiornato {n} snap: {list}', 'Aggiornati {n} snap: {list}']],
	['Updated 1 app: {list}', 'Aggiornata 1 app: {list}'],
	['Updated {n} apps: {list}', ['Aggiornata {n} app: {list}', 'Aggiornate {n} app: {list}']],
	['Uninstalled {name} and 1 other package', 'Disinstallato {name} e 1 altro pacchetto'],
	['Uninstalled {name} and {n} other packages', ['Disinstallato {name} e {n} altro pacchetto', 'Disinstallato {name} e altri {n} pacchetti']],
	['Uninstalled {name}', 'Disinstallato {name}'],
	// When snapd says it will refresh by itself.
	['today at {time}', 'oggi alle {time}'],
	['tomorrow at {time}', 'domani alle {time}'],
	['yesterday at {time}', 'ieri alle {time}'],
	['in {n} days, at {time}', ['tra {n} giorno, alle {time}', 'tra {n} giorni, alle {time}']],
	['{n} days ago, at {time}', ['{n} giorno fa, alle {time}', '{n} giorni fa, alle {time}']],
	['No snap was refreshed', 'Nessuno snap è stato aggiornato'],
	['Unused runtimes were removed from your user installation', 'Runtime inutilizzati rimossi dai tuoi Flatpak'],
	['Nothing unused was left in the system installation', 'Tra i Flatpak di sistema non c’era più nulla da rimuovere'],
	['The system Flatpak installation was already up to date', 'I Flatpak di sistema erano già aggiornati'],
	['Nothing was upgraded: {tool} had nothing it was willing to install', 'Nessun aggiornamento: {tool} non aveva nulla da installare'],
	['Your edited configuration files were kept. The new versions were written beside them and are not in use:', 'Le configurazioni che avevi modificato sono rimaste com’erano. Le versioni nuove sono accanto alle tue, non in uso:'],
	['This upgrade is not finished until you restart the machine. Nothing was restarted for you.', 'Per completare l’aggiornamento riavvia il computer. Quando farlo lo decidi tu.'],
	['The package index was refreshed, but {n} source(s) could not be reached, so what you see may be out of date for them:', ['L’elenco dei pacchetti è aggiornato, tranne {n} sorgente non raggiungibile. Per questa i dati potrebbero essere vecchi:', 'L’elenco dei pacchetti è aggiornato, tranne {n} sorgenti non raggiungibili. Per queste i dati potrebbero essere vecchi:']],
	['The package index is up to date', 'L’elenco dei pacchetti è aggiornato'],
	['dnf\'s repository metadata was refreshed, but 1 repository could not be reached: {list}', 'L’elenco di dnf è aggiornato, tranne 1 repository non raggiungibile: {list}'],
	['dnf\'s repository metadata was refreshed, but {n} repositories could not be reached: {list}', ['L’elenco di dnf è aggiornato, tranne {n} repository non raggiungibile: {list}', 'L’elenco di dnf è aggiornato, tranne {n} repository non raggiungibili: {list}']],
	['dnf\'s repository metadata was refreshed', 'L’elenco di dnf è aggiornato'],
	['pacman\'s repository databases were refreshed', 'L’elenco di pacman è aggiornato'],
	['The package servers could not be reached. Check the network connection.', 'I server dei pacchetti non rispondono. Controlla la connessione.'],
	['Freed {freed} MB of page cache ({before} MB → {after} MB)', 'Liberati {freed} MB di cache delle pagine ({before} MB → {after} MB)'],
	['no supported package manager was found on this machine', 'qui non c’è nessun gestore di pacchetti supportato'],
	['no packages were selected', 'non hai selezionato nessun pacchetto'],
	['no snaps were selected', 'non hai selezionato nessuno snap'],
	['no revisions were selected', 'non hai selezionato nessuna revisione'],
	['no items were selected', 'non hai selezionato nessun elemento'],
	['no packages given to upgrade', 'nessun pacchetto da aggiornare'],
	['no snaps given to refresh', 'nessuno snap da aggiornare'],
	['snap is not installed on this system', 'snap non è installato'],
	['flatpak is not installed on this system', 'flatpak non è installato'],
	['the flatpak scan stopped unexpectedly', 'l’analisi di Flatpak si è interrotta all’improvviso'],

	// What an uninstall would take with it.
	['this source removes nothing beyond the application itself', 'qui si rimuove solo l’app'],
	['It would remove {count} packages, more than CLeanux takes away in one go.', 'Rimuoverebbe {count} pacchetti: troppi per farlo da CLeanux in una volta sola.'],
	['It would also remove {list}, which the system marks as essential or important.', 'Rimuoverebbe anche {list}, che il sistema considera essenziali o importanti.'],
	['It would also remove {list}, which is protected on this system.', 'Rimuoverebbe anche {list}, che qui è protetto.'],
	['It would also install or change {list}.', 'Installerebbe o cambierebbe anche {list}.'],
	['apt would not remove anything for {name}', 'apt non rimuoverebbe nulla per {name}'],
	['apt would not remove anything', 'apt non rimuoverebbe nulla'],
	['{name} is not installed exactly once', '{name} non è installato una volta sola'],
	['rpm would not remove {name}: {cause}', 'rpm non rimuoverebbe {name}: {cause}'],
	['the packages that depend on {name} could not be worked out', 'impossibile capire quali pacchetti dipendono da {name}'],
	['This uninstall is not the one you confirmed: it would now also remove {added}, and no longer remove {gone}. Nothing was removed. Open the uninstall again to review the current list.', 'L’elenco è cambiato dopo la tua conferma: ora verrebbe rimosso anche {added}, e non più {gone}. Non è stato rimosso nulla. Riapri la disinstallazione per rivederlo.'],
	['This uninstall is not the one you confirmed: it would now also remove {added}. Nothing was removed. Open the uninstall again to review the current list.', 'L’elenco è cambiato dopo la tua conferma: ora verrebbe rimosso anche {added}. Non è stato rimosso nulla. Riapri la disinstallazione per rivederlo.'],
	['This uninstall is not the one you confirmed: it would no longer remove {gone}. Nothing was removed. Open the uninstall again to review the current list.', 'L’elenco è cambiato dopo la tua conferma: non verrebbe più rimosso {gone}. Non è stato rimosso nulla. Riapri la disinstallazione per rivederlo.'],
	['this uninstall would also install or change {list}: nothing was removed', 'verrebbe anche installato o cambiato {list}: non è stato rimosso nulla'],
	['this uninstall would also delete configuration files: nothing was removed', 'verrebbero eliminati anche dei file di configurazione: non è stato rimosso nulla'],
	['this uninstall would also remove {list}, which dpkg marks as essential, required or important: nothing was removed', 'verrebbe rimosso anche {list}, che dpkg considera essenziale o importante: non è stato rimosso nulla'],
	['this uninstall would also remove {list}, which CLeanux protects: nothing was removed', 'verrebbe rimosso anche {list}, che CLeanux protegge: non è stato rimosso nulla'],
	['{name} is a protected package: CLeanux will not uninstall it', '{name} è un pacchetto protetto: CLeanux non lo disinstalla'],
	['{name} is another name for {other}, which is a protected package: CLeanux will not uninstall it', '{name} è un altro nome di {other}, un pacchetto protetto: CLeanux non lo disinstalla'],
	['{name} is another name for {other}; ask for {same} directly so that what is confirmed and what is removed are the same package', '{name} è un altro nome di {other}; scegli {same}, così confermi il pacchetto giusto'],
	['{name} is marked Essential by dpkg: CLeanux will not uninstall an essential package', '{name} è essenziale per dpkg: CLeanux non lo disinstalla'],
	['{name} has dpkg priority \'{priority}\': CLeanux will not uninstall a required or important package', '{name} ha priorità «{priority}» per dpkg: CLeanux non lo disinstalla'],
	['{name} is installed for more than one architecture ({list}): name one explicitly', '{name} è installato per più architetture ({list}): indicane una'],
	['{name} is not currently installed (dpkg reports \'{status}\'): nothing to uninstall', '{name} non è installato (stato dpkg: «{status}»): niente da disinstallare'],
	['{name} is not currently installed: nothing to uninstall', '{name} non è installato: niente da disinstallare'],
	['{name} is not installed in the system Flatpak installation: nothing to uninstall', '{name} non è tra i Flatpak di sistema: niente da disinstallare'],
	['{name} is not an installed snap: nothing to remove', '{name} non è uno snap installato: niente da rimuovere'],
	['{name} is not a package awaiting purge: only packages dpkg lists as \'deinstall ok config-files\' may be purged', '{name} non è un pacchetto rimosso con la configurazione rimasta: si eliminano solo quelli che dpkg segna «deinstall ok config-files»'],
	['{name} is not a disabled snap revision: only revisions snap lists as \'disabled\' may be removed, so the revision currently in use is never touched', '{name} non è una vecchia revisione: si rimuovono solo quelle che snap segna «disabled», mai quella in uso'],
	['no revisions could be removed; snap refused all {n} of them', ['nessuna revisione rimossa; snap ha rifiutato l’unica richiesta', 'nessuna revisione rimossa; snap le ha rifiutate tutte e {n}']],
	['flatpak could not say what is unused: nothing was removed. {detail}', 'flatpak non sa dire cosa è inutilizzato: non è stato rimosso nulla. {detail}'],
	['Before that it had started to remove: {list}', 'Prima di fermarsi aveva iniziato a rimuovere: {list}'],

	// What an upgrade refuses to do.
	['This upgrade would REMOVE or PURGE {count} package(s): {list}. CLeanux will not remove software {more}: {command}', 'Questo aggiornamento RIMUOVEREBBE {count} pacchetti: {list}. CLeanux non rimuove programmi durante un aggiornamento, quindi non è cambiato nulla. Per procedere, esegui questo comando e leggi cosa dice: {command}'],
	['This upgrade would REMOVE {count} package(s): {list}. CLeanux will not remove software {more}: {command}', 'Questo aggiornamento RIMUOVEREBBE {count} pacchetti: {list}. CLeanux non rimuove programmi durante un aggiornamento, quindi non è cambiato nulla. Per procedere, esegui questo comando e leggi cosa dice: {command}'],
	['{tool} has no upgrade to install for {list}: nothing was changed. Refresh the list and choose again', '{tool} non ha aggiornamenti da installare per {list}: non è cambiato nulla. Aggiorna l’elenco e scegli di nuovo'],
	['another package operation is in progress, so the index was not refreshed: {detail}', 'un’altra operazione sui pacchetti è in corso: l’elenco non è stato aggiornato: {detail}'],
	['another package operation is in progress, so nothing was upgraded: {detail}', 'un’altra operazione sui pacchetti è in corso: non è stato aggiornato nulla: {detail}'],
	['another package operation is in progress, so nothing was removed: {detail}', 'un’altra operazione sui pacchetti è in corso: non è stato rimosso nulla: {detail}'],
	['another package operation is in progress, so nothing was purged: {detail}', 'un’altra operazione sui pacchetti è in corso: non è stato eliminato nulla: {detail}'],
	['{tool} could not work out what to do (status {status})', '{tool} non è riuscito a stabilire cosa fare (stato {status})'],
	['{tool} could not work out what to do: {detail}', '{tool} non è riuscito a stabilire cosa fare: {detail}'],
	['{tool} could not work out what to remove ({status}): {detail}', '{tool} non è riuscito a stabilire cosa rimuovere ({status}): {detail}'],
	['{tool} could not work out what to remove', '{tool} non è riuscito a stabilire cosa rimuovere'],
	['dnf would do more than remove packages ({line}): {cause}', 'dnf farebbe altro oltre a rimuovere pacchetti ({line}): {cause}'],
	['dnf\'s plan has a line that was not understood ({line}): {cause}', 'nel piano di dnf c’è una riga non riconosciuta ({line}): {cause}'],
	['dnf\'s plan lists {count} package(s) but its summary does not agree: {cause}', 'il piano di dnf elenca {count} pacchetti, ma il riepilogo non corrisponde: {cause}'],
	['dnf would do more than remove packages ({line})', 'dnf farebbe altro oltre a rimuovere pacchetti ({line})'],
	['dnf\'s plan has a line that was not understood ({line})', 'nel piano di dnf c’è una riga non riconosciuta ({line})'],
	['dnf\'s plan lists {count} package(s) but its summary does not agree', 'il piano di dnf elenca {count} pacchetti, ma il riepilogo non corrisponde'],
	['nothing was removed. {detail}', 'non è stato rimosso nulla. {detail}'],
	['nothing was removed.', 'non è stato rimosso nulla.'],

	// Startup: units and autostart entries.
	['Enabled {name}. {cause}', 'Attivato {name}. {cause}'],
	['Disabled {name}. {cause}', 'Disattivato {name}. {cause}'],
	['Enabled {name}', 'Attivato {name}'],
	['Disabled {name}', 'Disattivato {name}'],
	['Started Docker. {cause}', 'Docker avviato. {cause}'],
	['Stopped Docker. {cause}', 'Docker fermato. {cause}'],
	['Started Docker', 'Docker avviato'],
	['Stopped Docker', 'Docker fermato'],
	['{unit} was stopped, but {triggers} still activates it on demand — the next thing that talks to the Docker socket may start it again.', '{unit} è fermo, ma {triggers} lo avvia quando serve: il prossimo programma che usa Docker potrebbe riavviarlo.'],
	['systemd has no {unit} unit — Docker does not appear to be installed on this machine.', 'systemd non trova {unit}: Docker non sembra installato.'],
	['{id} will run at the next login again ({path}). Nothing was started now.', '{id} ripartirà dal prossimo accesso ({path}). Adesso non è stato avviato nulla.'],
	['{id} will not run at the next login ({path}). It was not stopped, so it keeps running until you log out.', '{id} non partirà più dal prossimo accesso ({path}). Se è in esecuzione, lo resta finché non esci.'],
	['{id} is enabled and will start with your next session. Nothing was started now.', '{id} partirà dal prossimo accesso. Adesso non è stato avviato nulla.'],
	['{id} will not start with your next session. It was not stopped, so it keeps running until you log out.', '{id} non partirà più dal prossimo accesso. Se è in esecuzione, lo resta finché non esci.'],
	['{unit} is enabled and will start at the next boot. Nothing was started now.', '{unit} partirà dal prossimo avvio. Adesso non è stato avviato nulla.'],
	['{unit} will not start at boot, but {triggers} still activates it on demand, so it can still run. Nothing was stopped now.', '{unit} non partirà più all’avvio, ma {triggers} può ancora avviarlo quando serve. Adesso non è stato fermato nulla.'],
	['{unit} will not start at the next boot. It was not stopped, so it keeps running until then.', '{unit} non partirà più dal prossimo avvio. Se è in esecuzione, fino ad allora lo resta.'],
	['{unit} cannot be {wanted}d: it is a static unit, with no [Install] section. It does not start on its own — something else pulls it in.', '{unit} non si può attivare né disattivare: è statico, senza sezione [Install]. Lo avvia qualcos’altro.'],
	['{unit} is masked, which is a stronger block than disabled: systemd refuses to start it by any route. Unmask it with \'{command}\' first.', '{unit} è mascherato: systemd non lo avvia in nessun caso. Prima sbloccalo con «{command}».'],
	['{unit} was produced by a generator at boot rather than written to disk, so there is no unit file to {wanted}.', '{unit} viene creato a ogni avvio: non c’è un file da modificare.'],
	['{unit} is an alias for another unit; change that one instead.', '{unit} è un alias di un altro servizio; cambia quello.'],
	['{unit} is enabled indirectly through one of its alternatives, so {wanted} here would not do what it looks like.', '{unit} dipende da una delle sue alternative: cambiarlo qui non avrebbe l’effetto che ti aspetti.'],
	['{unit} is a unit the system needs to boot, log in or reach the network, so CLeanux will not change it from a list. If you really mean to, run it yourself and watch what it says: {command}', '{unit} serve ad avviare il computer, ad accedere o ad andare in rete: CLeanux non lo cambia. Se vuoi farlo lo stesso, esegui questo comando e leggi cosa risponde: {command}'],
	['{unit} is already enabled.', '{unit} è già attivo.'],
	['{unit} is already disabled.', '{unit} è già disattivato.'],
	['systemd reports no enablement state for {unit}.', 'systemd non dice se {unit} è attivo.'],
	['{unit} is in state {state}, which CLeanux will not change.', '{unit} è nello stato {state}, che CLeanux non modifica.'],
	['systemd does not know a unit called {unit}', 'systemd non trova {unit}'],
	['{unit} is another name for {other}, which is protected. {detail}', '{unit} è un altro nome di {other}, che è protetto. {detail}'],
	['{unit} is another name for {other}; ask for {same} directly so that what is confirmed and what is changed are the same unit', '{unit} è un altro nome di {other}; scegli {same}, così confermi il servizio giusto'],
	['{unit} is backed by {path}, which is not in a systemd unit directory', '{unit} viene da {path}, che non è in una cartella di systemd'],
	['systemd is not installed on this machine', 'systemd non è installato su questo computer'],
	['could not find a system autostart entry named {id} to shadow', 'tra le app all’avvio di sistema non c’è {id}'],

	// Processes and sockets.
	['Signal sent to process {pid}', 'Segnale inviato al processo {pid}'],
	['process {pid} no longer exists', 'il processo {pid} non esiste più'],
	['pid {pid} has been reused since the list was read; nothing was terminated', 'il PID {pid} ora è di un altro processo; non è stato chiuso nulla'],
	['pid {pid} has been reused: expected start time {expected}, found {found}', 'il PID {pid} ora è di un altro processo: ora di avvio attesa {expected}, trovata {found}'],
	['could not signal process {pid}: {cause}', 'impossibile inviare il segnale al processo {pid}: {cause}'],
	['refusing to signal pid {pid}', 'il PID {pid} non può ricevere segnali da qui'],
	['none of the /proc/net tables could be read', 'impossibile leggere le tabelle in /proc/net'],
	['could not read any of the kernel\'s socket tables', 'impossibile leggere i socket dal kernel'],
	['Flask/dev server', 'Flask o un server di sviluppo'],
	['{name} dev server', 'un server di sviluppo {name}'],
	['there is nothing left to identify', 'niente da identificare'],
	['the I/O sampler is unavailable', 'la misura dell’I/O non è disponibile'],
	['cpu sampler unavailable', 'la misura della CPU non è disponibile'],
	['the CPU sampler is unavailable', 'la misura della CPU non è disponibile'],
	['the network sampler is unavailable', 'la misura della rete non è disponibile'],
	['the disk sampler is unavailable', 'la misura del disco non è disponibile'],
	['desktop index unavailable', 'l’elenco delle app non è disponibile'],
	['the task summary cache is unavailable', 'il riepilogo dei processi non è disponibile'],
	['meminfo unavailable', 'i dati sulla memoria non sono disponibili'],
	['could not read the system summary', 'impossibile leggere il riepilogo del sistema'],

	// Scans.
	['That operation stopped unexpectedly and was not completed.', 'L’operazione si è interrotta all’improvviso e non è stata completata.'],
	['the cleanup scan state could not be read', 'impossibile leggere lo stato dell’analisi'],
	['the previous scan could not be read', 'impossibile leggere l’analisi precedente'],
	['the scan could not be read', 'impossibile leggere l’analisi'],
	['the scan did not finish', 'l’analisi non è terminata'],
	['nothing has been scanned yet', 'ancora nessuna analisi'],
	['a scan is already running', 'c’è già un’analisi in corso'],
	['this scan was cancelled, so it is incomplete — run it again before deleting', 'analisi interrotta e incompleta — ripetila prima di eliminare'],
	['{path} is not part of the last scan', '{path} non fa parte dell’ultima analisi'],
	['your home directory is not accessible: {cause}', 'la tua cartella personale non è accessibile: {cause}'],
	['{path} is not accessible: {cause}', '{path} non è accessibile: {cause}'],
	['{path} is not accessible', '{path} non è accessibile'],
	['{path} is not a regular file', '{path} non è un file normale'],
	['path has no file name', 'il percorso non ha un nome di file'],
	['{path} does not exist', '{path} non esiste'],
	['{path} is not a directory', '{path} non è una cartella'],
	['{path} could not be read: {cause}', 'impossibile leggere {path}: {cause}'],
	['Disk', 'Disco'],

	// The helper itself.
	['Authentication was cancelled; nothing was deleted after that', 'Autenticazione annullata; dopo non è stato eliminato altro'],
	['Authentication was cancelled; nothing was {done}', 'Autenticazione annullata; non è cambiato nulla'],
	['The helper stopped before it could answer. Some of the work may have been done: refresh this list to see what changed', 'L’helper si è fermato prima di rispondere. Qualcosa potrebbe essere stato fatto: aggiorna l’elenco per controllare'],
	['The installed CLeanux helper is older than the app, so this was not done. Run the CLeanux installer again to update it.', 'L’helper installato è più vecchio dell’app, quindi non è stato fatto nulla. Per aggiornarlo, installa di nuovo CLeanux.'],
	['This copy of CLeanux is older than its installed helper, so this was not done. Close CLeanux and open it again; if the message comes back, run the CLeanux installer again.', 'L’app è più vecchia dell’helper installato, quindi non è stato fatto nulla. Chiudi e riapri CLeanux; se il messaggio ricompare, installalo di nuovo.'],
	['the privileged helper is not installed at {path}, so {cause}', 'l’helper non è installato in {path}, quindi {cause}'],
	['processes belonging to other users cannot be terminated', 'non si possono chiudere i processi di altri utenti'],
	['sockets belonging to other users cannot be identified', 'non si possono identificare i socket di altri utenti'],
	['apt\'s archive cache cannot be cleared', 'non si può svuotare la cache di apt'],
	['dnf\'s package cache cannot be cleared', 'non si può svuotare la cache di dnf'],
	['pacman\'s package cache cannot be cleared', 'non si può svuotare la cache di pacman'],
	['the page cache cannot be cleared', 'non si può svuotare la cache delle pagine'],
	['packages cannot be purged', 'non si possono eliminare le configurazioni'],
	['packages cannot be upgraded', 'non si possono aggiornare i pacchetti'],
	['snap revisions cannot be removed', 'non si possono rimuovere le revisioni degli snap'],
	['snaps cannot be refreshed', 'non si possono aggiornare gli snap'],
	['the snap cannot be removed', 'non si può rimuovere lo snap'],
	['the package cannot be uninstalled', 'non si può disinstallare il pacchetto'],
	['the application cannot be uninstalled from the system installation', 'non si può disinstallare l’app dai Flatpak di sistema'],
	['the system Flatpak installation cannot be cleaned', 'non si possono pulire i Flatpak di sistema'],
	['the system Flatpak installation cannot be updated', 'non si possono aggiornare i Flatpak di sistema'],
	['system units cannot be changed', 'non si possono modificare i servizi di sistema'],
	['Docker cannot be started', 'non si può avviare Docker'],
	['Docker cannot be stopped', 'non si può fermare Docker'],
	['the package index cannot be refreshed', 'non si può aggiornare l’elenco dei pacchetti'],
	['dnf\'s repository metadata cannot be refreshed', 'non si può aggiornare l’elenco di dnf'],
	['pacman\'s repository databases cannot be refreshed', 'non si può aggiornare l’elenco di pacman'],
	['could not write to the helper', 'impossibile scrivere all’helper'],
	['the helper did not return: {cause}', 'l’helper non è terminato: {cause}'],
	['could not send the request: {cause}', 'impossibile inviare la richiesta: {cause}'],
	['could not send the request to the helper', 'impossibile inviare la richiesta all’helper'],
	['the helper replied with something unreadable: {detail}', 'risposta dell’helper illeggibile: {detail}'],
	['the helper returned an unexpected result', 'l’helper ha dato un risultato inatteso'],

	// Files, and the programs CLeanux runs.
	['could not determine the configuration directory', 'impossibile trovare la cartella di configurazione'],
	['{path} has no parent directory', '{path} non ha una cartella superiore'],
	['{path} is a symlink; refusing to write through it', '{path} è un collegamento; CLeanux non lo modifica'],
	['could not read {path}: {cause}', 'impossibile leggere {path}: {cause}'],
	['cannot read {path}: {cause}', 'impossibile leggere {path}: {cause}'],
	['could not create {path}: {cause}', 'impossibile creare {path}: {cause}'],
	['could not write {path}: {cause}', 'impossibile scrivere {path}: {cause}'],
	['could not write to {path}: {cause}', 'impossibile scrivere in {path}: {cause}'],
	['could not replace {path}: {cause}', 'impossibile sostituire {path}: {cause}'],
	['could not remove {path}: {cause}', 'impossibile rimuovere {path}: {cause}'],
	['could not encode: {detail}', 'impossibile preparare i dati: {detail}'],
	['could not run {tool}: {cause}', 'impossibile eseguire {tool}: {cause}'],
	['cannot run {tool}: {cause}', 'impossibile eseguire {tool}: {cause}'],
	['cannot reach snapd at {path}: {cause}', 'impossibile raggiungere snapd in {path}: {cause}'],
	['cannot configure the snapd socket: {cause}', 'impossibile configurare il socket di snapd: {cause}'],
	['cannot talk to snapd: {cause}', 'impossibile comunicare con snapd: {cause}'],
	['cannot read snapd\'s reply: {cause}', 'impossibile leggere la risposta di snapd: {cause}'],
	['snapd returned something unreadable: {detail}', 'risposta di snapd illeggibile: {detail}'],
	['snapd refused the query: {detail}', 'snapd ha rifiutato la richiesta: {detail}'],
	['systemctl returned something unreadable: {detail}', 'risposta di systemctl illeggibile: {detail}'],
	['{tool} exited with status {status}', '{tool} è terminato con stato {status}'],
	['{tool} exited with {status}', '{tool} è terminato con {status}'],
	['{tool} failed: {cause}', '{tool} non è riuscito: {cause}'],

	// What Linux itself answers.
	['Permission denied (os error 13)', 'permesso negato (errore 13)'],
	['Operation not permitted (os error 1)', 'operazione non permessa (errore 1)'],
	['No such file or directory (os error 2)', 'il file o la cartella non esiste (errore 2)'],
	['No space left on device (os error 28)', 'spazio esaurito sul disco (errore 28)'],
	['Read-only file system (os error 30)', 'filesystem in sola lettura (errore 30)'],
	['Device or resource busy (os error 16)', 'dispositivo o risorsa occupata (errore 16)'],
	['Directory not empty (os error 39)', 'la cartella non è vuota (errore 39)'],
	['Connection refused (os error 111)', 'connessione rifiutata (errore 111)'],
	['Broken pipe (os error 32)', 'comunicazione interrotta (errore 32)']
];

interface Rule {
	pattern: RegExp;
	names: string[];
	italian: string | [string, string];
}

let rules: Rule[] | null = null;

/** Built at the first message in Italian: in English this list costs nothing. */
function compiled(): Rule[] {
	rules ??= BACKEND.map(([english, italian]) => {
		const names: string[] = [];
		const source = english
			.split(/(\{\w+\})/)
			.map((part) => {
				if (!/^\{\w+\}$/.test(part)) return part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
				const name = part.slice(1, -1);
				names.push(name);
				return name === 'n' || name === 'bytes' ? '(\\d+)' : '(.+?)';
			})
			.join('');
		return { pattern: new RegExp(`^${source}$`), names, italian };
	});
	return rules;
}

/** "nginx: no longer exists": whose it is stays, what happened is translated. */
function reason(text: string): string {
	const [, name, what] = /^([^:]+): (.+)$/.exec(text) ?? [];
	return what === undefined ? line(text) : `${name}: ${line(what)}`;
}

function line(text: string): string {
	for (const { pattern, names, italian } of compiled()) {
		const match = pattern.exec(text);
		if (!match) continue;
		const values = new Map(names.map((name, index) => [name, match[index + 1]]));
		const sentence = typeof italian === 'string' ? italian : italian[values.get('n') === '1' ? 0 : 1];
		return sentence.replace(/\{(\w+)\}/g, (whole, name: string) => {
			const value = values.get(name);
			if (value === undefined) return whole;
			if (name === 'n') return number(Number(value));
			if (name === 'bytes') return formatBytes(Number(value));
			if (name === 'causes') return value.split('; ').map(reason).join('; ');
			return name.startsWith('cause') ? line(value) : value;
		});
	}
	return text;
}

/** What the backend said, in the language in use. Takes a caught value as it is. */
export function tb(raw: unknown): string {
	const text = String(raw ?? '');
	if (locale.language !== 'it') return text;
	// Several lines are several sentences: a package manager's own words follow ours.
	return text
		.split('\n')
		.map((part) => {
			const lead = /^\s*/.exec(part)?.[0] ?? '';
			return lead + line(part.slice(lead.length));
		})
		.join('\n');
}
