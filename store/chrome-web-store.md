# Tweakers Submitchecker: teksten voor de Chrome Web Store

Upload: `tweakers-submitchecker-chrome-1.11.2.zip` (Manifest V3, versie 1.11.2).
Zichtbaarheid: **Niet vermeld** (unlisted). Alleen mensen met de link kunnen hem installeren.

## Winkelvermelding (Store listing)

**Naam:** Tweakers Submitchecker (komt uit de manifest)

**Korte beschrijving** (komt uit de manifest, 129 tekens):
Helpt bij de Tweakers submit queue: haalt bronartikelen op, herkent dubbele tips en markeert de tips die het meest kansrijk zijn.

**Gedetailleerde beschrijving:**

Tweakers Submitchecker is een hulpmiddel voor redacteuren die de submit queue van Tweakers (dsp.tweakers.net) beoordelen.

Op de pagina van de submit queue doet de extensie het volgende:
- Ze haalt van elke ingestuurde tip het bronartikel op en leest de publicatiedatum.
- Ze herkent tips over hetzelfde onderwerp, ook als de bronlink of de titel verschilt, en groepeert tips met dezelfde bedrijfsnaam.
- Ze vergelijkt de tips met de Tweakers-nieuwsfeed, zodat je ziet wat mogelijk al op de site staat.
- Ze markeert de tips die het meest kansrijk zijn (zonder ze aan te vinken): recent, vaak ingestuurd en nog niet op Tweakers. Bij dubbele tips telt alleen de oudste submit.
- Met één knop vink je alle minder goede tips aan, zodat je ze in één keer kunt verwijderen.
- Je kunt filteren (goede tips, minder goede tips, niet aangevinkt, twijfelgevallen, groepen) en sorteren (zoals Tweakers, goede tips eerst, op leeftijd van het artikel, groepen bij elkaar).

De extensie werkt alleen op de submit queue en verzamelt geen gegevens. Instellingen worden alleen lokaal in je browser bewaard.

**Categorie:** Hulpmiddelen (Tools) of Productiviteit (Productivity)
**Taal:** Nederlands
**Screenshot:** `screenshot-1280x800.png`
**Pictogram 128x128:** `icon-128.png` (zit ook in de zip)

## Privacypraktijken (Privacy practices)

**Enkel doel (Single purpose):**
Helpt redacteuren de Tweakers submit queue te beoordelen, door de bronartikelen van ingestuurde tips op te halen, dubbele tips te herkennen en de kansrijkste tips te markeren.

**Rechtvaardiging `storage`:**
Bewaart de instellingen van het paneel (vanaf hoeveel dagen een artikel oud is, automatisch controleren, feedcontrole, filter en sortering) lokaal in de browser.

**Rechtvaardiging hostrechten (`<all_urls>`):**
Ingestuurde tips linken naar willekeurige nieuwssites. Om de publicatiedatum en de titel van het bronartikel te lezen, moet de extensie die pagina kunnen ophalen, en het is vooraf niet bekend op welke site die staat. De extensie haalt alleen de links op die in de submit queue staan, plus de Tweakers-nieuwsfeed. Het content script draait alleen op dsp.tweakers.net/publiceren/queue/submit.

**Code op afstand (Remote code):**
Nee, ik gebruik geen code op afstand. Alle JavaScript zit in het pakket. Opgehaalde pagina's worden alleen als tekst gelezen en nooit uitgevoerd.

**Gegevensgebruik (Data usage):**
Vink bij de soorten gegevens niets aan. Vink de drie verklaringen wel aan:
- Ik verkoop of draag gebruikersgegevens niet over aan derden, behalve in de goedgekeurde gevallen.
- Ik gebruik of draag gebruikersgegevens niet over voor doeleinden die niets met het enkele doel van mijn item te maken hebben.
- Ik gebruik of draag gebruikersgegevens niet over om kredietwaardigheid te bepalen of voor leningen.

**Verklaring (ook bruikbaar als privacybeleid):**
Tweakers Submitchecker verzamelt, bewaart en verstuurt geen persoonsgegevens of gebruiksgegevens. De extensie heeft geen eigen server en gebruikt geen analytics. Ze haalt alleen de bronartikelen op die in de submit queue staan, en de Tweakers-nieuwsfeed, en verwerkt die lokaal in de browser. Alleen de instellingen van de extensie worden lokaal opgeslagen (chrome.storage.local) en verlaten de browser niet.
