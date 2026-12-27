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
	['nothing was deleted: every item was outside your home directory, on another drive, outside the scanned folder, or no longer there', 'non è stato eliminato nulla: ogni elemento era fuori dalla tua cartella personale, su un altro disco, fuori dalla cartella analizzata, o non c’era più'],
	['nothing was deleted: none of the selected items are part of this category\'s last scan — scan again before deleting', 'non è stato eliminato nulla: nessuno degli elementi scelti fa parte dell’ultima analisi di questa categoria — ripeti l’analisi prima di eliminare'],
	['nothing was deleted', 'non è stato eliminato nulla'],
	['no files were deleted', 'nessun file è stato eliminato'],

	// Docker: what was removed, and what became of a stack.
	['{cause} {n} failed: {causes}', ['{cause} {n} non riuscito: {causes}', '{cause} {n} non riusciti: {causes}']],
	['{cause} {n} item(s) were refused because they were not in the last scan.', ['{cause} {n} elemento rifiutato perché non era nell’ultima analisi.', '{cause} {n} elementi rifiutati perché non erano nell’ultima analisi.']],
	['Removed {n} item(s), freeing {bytes} bytes, plus {more} whose size the daemon never reported.', ['{n} elemento rimosso, {bytes} liberati, più {more} di cui Docker non ha mai detto la dimensione.', '{n} elementi rimossi, {bytes} liberati, più {more} di cui Docker non ha mai detto la dimensione.']],
	['Removed {n} item(s), freeing {bytes} bytes.', ['{n} elemento rimosso, {bytes} liberati.', '{n} elementi rimossi, {bytes} liberati.']],
	['nothing was removed: none of those items were in the last scan. Scan again so the sizes on screen are the ones being deleted.', 'non è stato rimosso nulla: nessuno di quegli elementi era nell’ultima analisi. Ripeti l’analisi, così le dimensioni che vedi sono quelle di ciò che elimini.'],
	['nothing was removed — {causes}', 'non è stato rimosso nulla — {causes}'],
	['nothing was selected', 'non hai selezionato nulla'],
	['Build cache pruned, freeing {bytes} bytes.', 'Cache di build svuotata, {bytes} liberati.'],
	['Containers outside a stack: {cause}', 'Container fuori dagli stack: {cause}'],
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
	['this confirmation no longer matches the preview it came from — preview again', 'questa conferma non corrisponde più alla sua anteprima — riaprila'],
	['{key} is no longer set on this container — it was probably recreated since the list was read', '{key} non è più impostata su questo container — probabilmente è stato ricreato dopo la lettura dell’elenco'],
	['already following {n} containers — close one before opening another', ['segui già {n} container — chiudilo prima di aprirne un altro', 'segui già {n} container — chiudine uno prima di aprirne un altro']],
	['no containers are in the stack "{name}" any more — refresh to see what is actually running', 'nello stack «{name}» non c’è più nessun container — aggiorna per vedere che cosa è davvero in esecuzione'],
	['no containers outside a stack any more — refresh to see what is actually running', 'fuori dagli stack non c’è più nessun container — aggiorna per vedere che cosa è davvero in esecuzione'],
	['no longer exists — it was removed since the preview', 'non esiste più — è stato rimosso dopo l’anteprima'],
	['This daemon speaks API {version}, older than the {needed} this tab needs to report CPU and memory correctly. Containers are listed; live figures are not shown.', 'Questa versione di Docker usa l’API {version}, più vecchia della {needed} che serve qui per leggere CPU e memoria. I container sono elencati; i valori dal vivo no.'],
	['Container {id} started.', 'Container {id} avviato.'],
	['Container {id} stopped.', 'Container {id} fermato.'],
	['Container {id} restarted.', 'Container {id} riavviato.'],
	['Container {id} removed.', 'Container {id} rimosso.'],
	['the stream registry is unavailable', 'il registro dei flussi non è disponibile'],
	['Docker is installed but its daemon is not running.', 'Docker è installato ma il suo servizio non è in esecuzione.'],
	['No Docker socket on this machine.', 'Su questo computer non c’è un socket di Docker.'],
	['Your user cannot open the Docker socket. Adding yourself to the `docker` group grants access — note that this is equivalent to root on this machine, because a container can mount the whole filesystem. Run it yourself if you want that:', 'Il tuo utente non può aprire il socket di Docker. Per avere accesso puoi aggiungerti al gruppo `docker` — tieni presente che equivale a essere root su questo computer, perché un container può montare tutto il filesystem. Se è quello che vuoi, esegui tu:'],
	['the daemon refused (HTTP {code}): {cause}', 'Docker ha rifiutato (HTTP {code}): {cause}'],
	['not a valid Docker identifier: {id}', 'non è un identificativo Docker valido: {id}'],
	['no Docker socket at {path}', 'nessun socket di Docker in {path}'],
	['permission denied opening {path}', 'permesso negato aprendo {path}'],
	['nothing is listening on {path}', 'nessuno è in ascolto su {path}'],
	['unreadable response: {detail}', 'risposta illeggibile: {detail}'],
	['response exceeded the {size} byte limit and was not read', 'la risposta superava il limite di {size} byte e non è stata letta'],
	['the daemon answered HTTP {code}', 'Docker ha risposto HTTP {code}'],
	['[a {size} byte log frame was skipped: too large to display]', '[saltato un blocco di log di {size} byte: troppo grande da mostrare]'],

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
	['Unused runtimes were removed from your user installation', 'I runtime inutilizzati sono stati rimossi dalla tua installazione utente'],
	['Nothing unused was left in the system installation', 'Nell’installazione di sistema non c’era più nulla di inutilizzato'],
	['The system Flatpak installation was already up to date', 'L’installazione Flatpak di sistema era già aggiornata'],
	['Nothing was upgraded: {tool} had nothing it was willing to install', 'Non è stato aggiornato nulla: {tool} non aveva niente da installare'],
	['Your edited configuration files were kept. The new versions were written beside them and are not in use:', 'I file di configurazione che avevi modificato sono rimasti com’erano. Le versioni nuove sono state scritte accanto e non sono in uso:'],
	['This upgrade is not finished until you restart the machine. Nothing was restarted for you.', 'L’aggiornamento sarà completo solo dopo un riavvio del computer. Non è stato riavviato nulla al posto tuo.'],
	['The package index was refreshed, but {n} source(s) could not be reached, so what you see may be out of date for them:', ['L’indice dei pacchetti è aggiornato, ma {n} sorgente non era raggiungibile: quello che vedi di suo potrebbe essere vecchio:', 'L’indice dei pacchetti è aggiornato, ma {n} sorgenti non erano raggiungibili: quello che vedi di loro potrebbe essere vecchio:']],
	['The package index is up to date', 'L’indice dei pacchetti è aggiornato'],
	['dnf\'s repository metadata was refreshed, but 1 repository could not be reached: {list}', 'I metadati dei repository di dnf sono aggiornati, ma 1 repository non era raggiungibile: {list}'],
	['dnf\'s repository metadata was refreshed, but {n} repositories could not be reached: {list}', ['I metadati dei repository di dnf sono aggiornati, ma {n} repository non era raggiungibile: {list}', 'I metadati dei repository di dnf sono aggiornati, ma {n} repository non erano raggiungibili: {list}']],
	['dnf\'s repository metadata was refreshed', 'I metadati dei repository di dnf sono aggiornati'],
	['pacman\'s repository databases were refreshed', 'I database dei repository di pacman sono aggiornati'],
	['The package servers could not be reached. Check the network connection.', 'I server dei pacchetti non sono raggiungibili. Controlla la connessione di rete.'],
	['Freed {freed} MB of page cache ({before} MB → {after} MB)', 'Liberati {freed} MB di cache delle pagine ({before} MB → {after} MB)'],
	['no supported package manager was found on this machine', 'su questo computer non c’è un gestore di pacchetti supportato'],
	['no packages were selected', 'non hai selezionato nessun pacchetto'],
	['no snaps were selected', 'non hai selezionato nessuno snap'],
	['no revisions were selected', 'non hai selezionato nessuna revisione'],
	['no items were selected', 'non hai selezionato nessun elemento'],
	['no packages given to upgrade', 'nessun pacchetto indicato da aggiornare'],
	['no snaps given to refresh', 'nessuno snap indicato da aggiornare'],
	['snap is not installed on this system', 'snap non è installato su questo sistema'],
	['flatpak is not installed on this system', 'flatpak non è installato su questo sistema'],
	['the flatpak scan stopped unexpectedly', 'l’analisi di Flatpak si è interrotta inaspettatamente'],

	// What an uninstall would take with it.
	['this source removes nothing beyond the application itself', 'questa origine non rimuove altro che l’applicazione stessa'],
	['It would remove {count} packages, more than CLeanux takes away in one go.', 'Rimuoverebbe {count} pacchetti, più di quanti CLeanux ne tolga in una volta.'],
	['It would also remove {list}, which the system marks as essential or important.', 'Rimuoverebbe anche {list}, che il sistema considera essenziali o importanti.'],
	['It would also remove {list}, which is protected on this system.', 'Rimuoverebbe anche {list}, che su questo sistema è protetto.'],
	['It would also install or change {list}.', 'Installerebbe o cambierebbe anche {list}.'],
	['apt would not remove anything for {name}', 'apt non rimuoverebbe nulla per {name}'],
	['apt would not remove anything', 'apt non rimuoverebbe nulla'],
	['{name} is not installed exactly once', '{name} non è installato una volta sola'],
	['rpm would not remove {name}: {cause}', 'rpm non rimuoverebbe {name}: {cause}'],
	['the packages that depend on {name} could not be worked out', 'non è stato possibile capire quali pacchetti dipendono da {name}'],
	['This uninstall is not the one you confirmed: it would now also remove {added}, and no longer remove {gone}. Nothing was removed. Open the uninstall again to review the current list.', 'Questa disinstallazione non è quella che hai confermato: ora rimuoverebbe anche {added}, e non più {gone}. Non è stato rimosso nulla. Riapri la disinstallazione per vedere l’elenco attuale.'],
	['This uninstall is not the one you confirmed: it would now also remove {added}. Nothing was removed. Open the uninstall again to review the current list.', 'Questa disinstallazione non è quella che hai confermato: ora rimuoverebbe anche {added}. Non è stato rimosso nulla. Riapri la disinstallazione per vedere l’elenco attuale.'],
	['This uninstall is not the one you confirmed: it would no longer remove {gone}. Nothing was removed. Open the uninstall again to review the current list.', 'Questa disinstallazione non è quella che hai confermato: non rimuoverebbe più {gone}. Non è stato rimosso nulla. Riapri la disinstallazione per vedere l’elenco attuale.'],
	['this uninstall would also install or change {list}: nothing was removed', 'questa disinstallazione installerebbe o cambierebbe anche {list}: non è stato rimosso nulla'],
	['this uninstall would also delete configuration files: nothing was removed', 'questa disinstallazione eliminerebbe anche dei file di configurazione: non è stato rimosso nulla'],
	['this uninstall would also remove {list}, which dpkg marks as essential, required or important: nothing was removed', 'questa disinstallazione rimuoverebbe anche {list}, che dpkg considera essenziali, richiesti o importanti: non è stato rimosso nulla'],
	['this uninstall would also remove {list}, which CLeanux protects: nothing was removed', 'questa disinstallazione rimuoverebbe anche {list}, che CLeanux protegge: non è stato rimosso nulla'],
	['{name} is a protected package: CLeanux will not uninstall it', '{name} è un pacchetto protetto: CLeanux non lo disinstalla'],
	['{name} is another name for {other}, which is a protected package: CLeanux will not uninstall it', '{name} è un altro nome di {other}, che è un pacchetto protetto: CLeanux non lo disinstalla'],
	['{name} is another name for {other}; ask for {same} directly so that what is confirmed and what is removed are the same package', '{name} è un altro nome di {other}; scegli direttamente {same}, così il pacchetto che confermi è quello che viene rimosso'],
	['{name} is marked Essential by dpkg: CLeanux will not uninstall an essential package', '{name} è segnato come essenziale da dpkg: CLeanux non disinstalla un pacchetto essenziale'],
	['{name} has dpkg priority \'{priority}\': CLeanux will not uninstall a required or important package', '{name} ha priorità dpkg «{priority}»: CLeanux non disinstalla un pacchetto richiesto o importante'],
	['{name} is installed for more than one architecture ({list}): name one explicitly', '{name} è installato per più architetture ({list}): indicane una'],
	['{name} is not currently installed (dpkg reports \'{status}\'): nothing to uninstall', '{name} non è installato (dpkg riporta «{status}»): non c’è nulla da disinstallare'],
	['{name} is not currently installed: nothing to uninstall', '{name} non è installato: non c’è nulla da disinstallare'],
	['{name} is not installed in the system Flatpak installation: nothing to uninstall', '{name} non è nell’installazione Flatpak di sistema: non c’è nulla da disinstallare'],
	['{name} is not an installed snap: nothing to remove', '{name} non è uno snap installato: non c’è nulla da rimuovere'],
	['{name} is not a package awaiting purge: only packages dpkg lists as \'deinstall ok config-files\' may be purged', '{name} non è un pacchetto di cui resta solo la configurazione: si eliminano solo quelli che dpkg elenca come «deinstall ok config-files»'],
	['{name} is not a disabled snap revision: only revisions snap lists as \'disabled\' may be removed, so the revision currently in use is never touched', '{name} non è una revisione disattivata: si rimuovono solo quelle che snap elenca come «disabled», così la revisione in uso non viene mai toccata'],
	['no revisions could be removed; snap refused all {n} of them', ['nessuna revisione rimossa; snap ha rifiutato l’unica richiesta', 'nessuna revisione rimossa; snap le ha rifiutate tutte e {n}']],
	['flatpak could not say what is unused: nothing was removed. {detail}', 'flatpak non ha saputo dire che cosa è inutilizzato: non è stato rimosso nulla. {detail}'],
	['Before that it had started to remove: {list}', 'Prima di fermarsi aveva iniziato a rimuovere: {list}'],

	// What an upgrade refuses to do.
	['This upgrade would REMOVE or PURGE {count} package(s): {list}. CLeanux will not remove software {more}: {command}', 'Questo aggiornamento RIMUOVEREBBE {count} pacchetti: {list}. CLeanux non rimuove programmi con un pulsante di aggiornamento, quindi non è cambiato nulla. Se vuoi procedere, esegui tu questo comando e leggi che cosa dice: {command}'],
	['This upgrade would REMOVE {count} package(s): {list}. CLeanux will not remove software {more}: {command}', 'Questo aggiornamento RIMUOVEREBBE {count} pacchetti: {list}. CLeanux non rimuove programmi con un pulsante di aggiornamento, quindi non è cambiato nulla. Se vuoi procedere, esegui tu questo comando e leggi che cosa dice: {command}'],
	['{tool} has no upgrade to install for {list}: nothing was changed. Refresh the list and choose again', '{tool} non ha aggiornamenti da installare per {list}: non è cambiato nulla. Aggiorna l’elenco e scegli di nuovo'],
	['another package operation is in progress, so the index was not refreshed: {detail}', 'è in corso un’altra operazione sui pacchetti, quindi l’indice non è stato aggiornato: {detail}'],
	['another package operation is in progress, so nothing was upgraded: {detail}', 'è in corso un’altra operazione sui pacchetti, quindi non è stato aggiornato nulla: {detail}'],
	['another package operation is in progress, so nothing was removed: {detail}', 'è in corso un’altra operazione sui pacchetti, quindi non è stato rimosso nulla: {detail}'],
	['another package operation is in progress, so nothing was purged: {detail}', 'è in corso un’altra operazione sui pacchetti, quindi non è stato eliminato nulla: {detail}'],
	['{tool} could not work out what to do (status {status})', '{tool} non è riuscito a stabilire che cosa fare (stato {status})'],
	['{tool} could not work out what to do: {detail}', '{tool} non è riuscito a stabilire che cosa fare: {detail}'],
	['{tool} could not work out what to remove ({status}): {detail}', '{tool} non è riuscito a stabilire che cosa rimuovere ({status}): {detail}'],
	['{tool} could not work out what to remove', '{tool} non è riuscito a stabilire che cosa rimuovere'],
	['dnf would do more than remove packages ({line}): {cause}', 'dnf farebbe altro oltre a rimuovere pacchetti ({line}): {cause}'],
	['dnf\'s plan has a line that was not understood ({line}): {cause}', 'il piano di dnf ha una riga che non è stata capita ({line}): {cause}'],
	['dnf\'s plan lists {count} package(s) but its summary does not agree: {cause}', 'il piano di dnf elenca {count} pacchetti, ma il suo riepilogo non è d’accordo: {cause}'],
	['dnf would do more than remove packages ({line})', 'dnf farebbe altro oltre a rimuovere pacchetti ({line})'],
	['dnf\'s plan has a line that was not understood ({line})', 'il piano di dnf ha una riga che non è stata capita ({line})'],
	['dnf\'s plan lists {count} package(s) but its summary does not agree', 'il piano di dnf elenca {count} pacchetti, ma il suo riepilogo non è d’accordo'],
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
	['{unit} was stopped, but {triggers} still activates it on demand — the next thing that talks to the Docker socket may start it again.', '{unit} è stato fermato, ma {triggers} lo avvia ancora quando serve — il prossimo programma che usa il socket di Docker potrebbe riavviarlo.'],
	['systemd has no {unit} unit — Docker does not appear to be installed on this machine.', 'systemd non ha un’unità {unit} — su questo computer Docker non sembra installato.'],
	['{id} will run at the next login again ({path}). Nothing was started now.', '{id} si avvierà di nuovo al prossimo accesso ({path}). Per ora non è stato avviato nulla.'],
	['{id} will not run at the next login ({path}). It was not stopped, so it keeps running until you log out.', '{id} non si avvierà al prossimo accesso ({path}). Non è stato fermato: resta in esecuzione finché non esci.'],
	['{id} is enabled and will start with your next session. Nothing was started now.', '{id} è attivo e si avvierà con la tua prossima sessione. Per ora non è stato avviato nulla.'],
	['{id} will not start with your next session. It was not stopped, so it keeps running until you log out.', '{id} non si avvierà con la tua prossima sessione. Non è stato fermato: resta in esecuzione finché non esci.'],
	['{unit} is enabled and will start at the next boot. Nothing was started now.', '{unit} è attivo e si avvierà alla prossima accensione. Per ora non è stato avviato nulla.'],
	['{unit} will not start at boot, but {triggers} still activates it on demand, so it can still run. Nothing was stopped now.', '{unit} non si avvierà all’accensione, ma {triggers} lo avvia ancora quando serve, quindi può ancora partire. Per ora non è stato fermato nulla.'],
	['{unit} will not start at the next boot. It was not stopped, so it keeps running until then.', '{unit} non si avvierà alla prossima accensione. Non è stato fermato: fino ad allora resta in esecuzione.'],
	['{unit} cannot be {wanted}d: it is a static unit, with no [Install] section. It does not start on its own — something else pulls it in.', '{unit} non si può attivare né disattivare: è un’unità statica, senza sezione [Install]. Non parte da sola — la richiama qualcos’altro.'],
	['{unit} is masked, which is a stronger block than disabled: systemd refuses to start it by any route. Unmask it with \'{command}\' first.', '{unit} è mascherata, un blocco più forte della disattivazione: systemd non la avvia in nessun modo. Prima sbloccala con «{command}».'],
	['{unit} was produced by a generator at boot rather than written to disk, so there is no unit file to {wanted}.', '{unit} viene creata a ogni accensione e non è scritta su disco, quindi non c’è un file da modificare.'],
	['{unit} is an alias for another unit; change that one instead.', '{unit} è un altro nome di un’altra unità; cambia quella.'],
	['{unit} is enabled indirectly through one of its alternatives, so {wanted} here would not do what it looks like.', '{unit} è attivata indirettamente da una delle sue alternative, quindi cambiarla qui non farebbe quello che sembra.'],
	['{unit} is a unit the system needs to boot, log in or reach the network, so CLeanux will not change it from a list. If you really mean to, run it yourself and watch what it says: {command}', '{unit} è un’unità che serve al sistema per avviarsi, accedere o usare la rete, quindi CLeanux non la modifica da un elenco. Se vuoi davvero farlo, esegui tu questo comando e leggi che cosa risponde: {command}'],
	['{unit} is already enabled.', '{unit} è già attiva.'],
	['{unit} is already disabled.', '{unit} è già disattivata.'],
	['systemd reports no enablement state for {unit}.', 'systemd non riporta se {unit} è attiva o no.'],
	['{unit} is in state {state}, which CLeanux will not change.', '{unit} è nello stato {state}, che CLeanux non modifica.'],
	['systemd does not know a unit called {unit}', 'systemd non conosce un’unità chiamata {unit}'],
	['{unit} is another name for {other}, which is protected. {detail}', '{unit} è un altro nome di {other}, che è protetta. {detail}'],
	['{unit} is another name for {other}; ask for {same} directly so that what is confirmed and what is changed are the same unit', '{unit} è un altro nome di {other}; scegli direttamente {same}, così l’unità che confermi è quella che viene modificata'],
	['{unit} is backed by {path}, which is not in a systemd unit directory', '{unit} viene da {path}, che non è in una cartella di unità di systemd'],
	['systemd is not installed on this machine', 'systemd non è installato su questo computer'],
	['could not find a system autostart entry named {id} to shadow', 'non c’è una voce di avvio di sistema chiamata {id} da nascondere'],

	// Processes and sockets.
	['Signal sent to process {pid}', 'Segnale inviato al processo {pid}'],
	['process {pid} no longer exists', 'il processo {pid} non esiste più'],
	['pid {pid} has been reused since the list was read; nothing was terminated', 'il PID {pid} è stato riassegnato dopo la lettura dell’elenco; non è stato chiuso nulla'],
	['pid {pid} has been reused: expected start time {expected}, found {found}', 'il PID {pid} è stato riassegnato: ora di avvio attesa {expected}, trovata {found}'],
	['could not signal process {pid}: {cause}', 'impossibile inviare il segnale al processo {pid}: {cause}'],
	['refusing to signal pid {pid}', 'il PID {pid} non può ricevere segnali da qui'],
	['none of the /proc/net tables could be read', 'non è stato possibile leggere nessuna tabella in /proc/net'],
	['could not read any of the kernel\'s socket tables', 'non è stato possibile leggere nessuna tabella dei socket del kernel'],
	['Flask/dev server', 'Flask o un server di sviluppo'],
	['{name} dev server', 'un server di sviluppo {name}'],
	['there is nothing left to identify', 'non è rimasto nulla da identificare'],
	['the I/O sampler is unavailable', 'la misura dell’I/O non è disponibile'],
	['cpu sampler unavailable', 'la misura della CPU non è disponibile'],
	['the CPU sampler is unavailable', 'la misura della CPU non è disponibile'],
	['the network sampler is unavailable', 'la misura della rete non è disponibile'],
	['the disk sampler is unavailable', 'la misura del disco non è disponibile'],
	['desktop index unavailable', 'l’indice delle applicazioni non è disponibile'],
	['the task summary cache is unavailable', 'il riepilogo dei processi non è disponibile'],
	['meminfo unavailable', 'i dati sulla memoria non sono disponibili'],
	['could not read the system summary', 'non è stato possibile leggere il riepilogo del sistema'],

	// Scans.
	['That operation stopped unexpectedly and was not completed.', 'L’operazione si è interrotta inaspettatamente e non è stata completata.'],
	['the cleanup scan state could not be read', 'non è stato possibile leggere lo stato dell’analisi'],
	['the previous scan could not be read', 'non è stato possibile leggere l’analisi precedente'],
	['the scan could not be read', 'non è stato possibile leggere l’analisi'],
	['the scan did not finish', 'l’analisi non è terminata'],
	['nothing has been scanned yet', 'non è stato ancora analizzato nulla'],
	['a scan is already running', 'c’è già un’analisi in corso'],
	['this scan was cancelled, so it is incomplete — run it again before deleting', 'questa analisi è stata interrotta, quindi è incompleta — ripetila prima di eliminare'],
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
	['Authentication was cancelled; nothing was deleted after that', 'Autenticazione annullata; da lì in poi non è stato eliminato nulla'],
	['Authentication was cancelled; nothing was {done}', 'Autenticazione annullata; non è cambiato nulla'],
	['The helper stopped before it could answer. Some of the work may have been done: refresh this list to see what changed', 'L’helper si è fermato prima di rispondere. Una parte del lavoro potrebbe essere stata fatta: aggiorna questo elenco per vedere che cosa è cambiato'],
	['The installed CLeanux helper is older than the app, so this was not done. Run the CLeanux installer again to update it.', 'L’helper di CLeanux installato è più vecchio dell’app, quindi non è stato fatto nulla. Esegui di nuovo l’installazione di CLeanux per aggiornarlo.'],
	['This copy of CLeanux is older than its installed helper, so this was not done. Close CLeanux and open it again; if the message comes back, run the CLeanux installer again.', 'Questa copia di CLeanux è più vecchia dell’helper installato, quindi non è stato fatto nulla. Chiudi CLeanux e riaprilo; se il messaggio ricompare, esegui di nuovo l’installazione.'],
	['the privileged helper is not installed at {path}, so {cause}', 'l’helper con privilegi non è installato in {path}, quindi {cause}'],
	['processes belonging to other users cannot be terminated', 'i processi di altri utenti non si possono chiudere'],
	['sockets belonging to other users cannot be identified', 'i socket di altri utenti non si possono identificare'],
	['apt\'s archive cache cannot be cleared', 'la cache di apt non si può svuotare'],
	['dnf\'s package cache cannot be cleared', 'la cache dei pacchetti di dnf non si può svuotare'],
	['pacman\'s package cache cannot be cleared', 'la cache dei pacchetti di pacman non si può svuotare'],
	['the page cache cannot be cleared', 'la cache delle pagine non si può svuotare'],
	['packages cannot be purged', 'le configurazioni dei pacchetti non si possono eliminare'],
	['packages cannot be upgraded', 'i pacchetti non si possono aggiornare'],
	['snap revisions cannot be removed', 'le revisioni degli snap non si possono rimuovere'],
	['snaps cannot be refreshed', 'gli snap non si possono aggiornare'],
	['the snap cannot be removed', 'lo snap non si può rimuovere'],
	['the package cannot be uninstalled', 'il pacchetto non si può disinstallare'],
	['the application cannot be uninstalled from the system installation', 'l’applicazione non si può disinstallare dall’installazione di sistema'],
	['the system Flatpak installation cannot be cleaned', 'l’installazione Flatpak di sistema non si può ripulire'],
	['the system Flatpak installation cannot be updated', 'l’installazione Flatpak di sistema non si può aggiornare'],
	['system units cannot be changed', 'le unità di sistema non si possono modificare'],
	['Docker cannot be started', 'Docker non si può avviare'],
	['Docker cannot be stopped', 'Docker non si può fermare'],
	['the package index cannot be refreshed', 'l’indice dei pacchetti non si può aggiornare'],
	['dnf\'s repository metadata cannot be refreshed', 'i metadati dei repository di dnf non si possono aggiornare'],
	['pacman\'s repository databases cannot be refreshed', 'i database dei repository di pacman non si possono aggiornare'],
	['could not write to the helper', 'impossibile scrivere all’helper'],
	['the helper did not return: {cause}', 'l’helper non è terminato: {cause}'],
	['could not send the request: {cause}', 'impossibile inviare la richiesta: {cause}'],
	['could not send the request to the helper', 'impossibile inviare la richiesta all’helper'],
	['the helper replied with something unreadable: {detail}', 'l’helper ha risposto con qualcosa di illeggibile: {detail}'],
	['the helper returned an unexpected result', 'l’helper ha dato un risultato inatteso'],

	// Files, and the programs CLeanux runs.
	['could not determine the configuration directory', 'non è stato possibile trovare la cartella di configurazione'],
	['{path} has no parent directory', '{path} non ha una cartella superiore'],
	['{path} is a symlink; refusing to write through it', '{path} è un collegamento; CLeanux non ci scrive attraverso'],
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
	['snapd returned something unreadable: {detail}', 'snapd ha risposto con qualcosa di illeggibile: {detail}'],
	['snapd refused the query: {detail}', 'snapd ha rifiutato la richiesta: {detail}'],
	['systemctl returned something unreadable: {detail}', 'systemctl ha risposto con qualcosa di illeggibile: {detail}'],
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
