# BIG MONEY BTC — prywatny terminal

Wersja 2.1.0 • Język polski • GitHub Actions + Cloudflare Workers + D1
Nowe funkcje, testy i aktualizacja istniejącej instalacji → [INWESTYCJE.md](INWESTYCJE.md).

Prywatny **wywiad rynkowy** BTC i ETH, z jawnymi sygnałami BUY / SELL / WAIT. Dziennik spot działa w przeglądarce. Aplikacja nie wysyła zleceń i nie potrzebuje kluczy giełdy. Hipotezy nie są gwarancją ani skalibrowanym prawdopodobieństwem.
 
## Co działa
 
- Prywatny responsywny panel z hasłem, sesją 12 h, ograniczeniem prób logowania i ochroną API oraz eksportów.
- GitHub Actions co 30 minut (17 i 47 minuta godzin UTC; opóźnienie jest możliwe).
- Big Money Outlook: osobny model opisowy historii BTC od 1.01.2021, odświeżany co tydzień, z podziałem na reżimy, niezachodzące okna 24h i jawnym rozmiarem próby.
- Market Positioning BTC/ETH: liczone na danych dostępnych przed późniejszym ruchem hipotezy o zatłoczeniu longów/shortów; rozbieżność spot/futures, funding, OI, konta, kontekst większych pozycji.
- Rynek BTC: kurs, zmienność, wolumen, order book, spot CVD. ETH: kurs, siła względna i SMT.
- Kapitał: ETF spot BTC USA, Fear & Greed, futures OI/funding oraz opcjonalne dane CoinGlass.
- Filtr wiadomości: komunikaty u źródła, analiza techniczna i niepotwierdzone relacje. Alerty nie są transakcjami.
- Pięć pytań na głównym ekranie: stan rynku, przepływy, wiarygodność, scenariusze i warunki zmiany oceny.
- Sygnały BTC BUY / SELL / WAIT, bez HOLD (panel nie zna rzeczywistych pozycji). BUY = warunki wzrostowe, SELL = warunki defensywne, WAIT = brak nowego kierunkowego sygnału, nie polecenie zamknięcia pozycji.
- Rzeczywiste pomiary kursu po 4, 24 i 72 h dla kierunkowych hipotez. Audyt bez wyliczania zysków, salda, wielkości pozycji ani fałszywych procentów prawdopodobieństwa.
- Zakładka Sprawdź pomysł: odczyt na żądanie BTC/ETH i kalkulator hipotetycznego wejścia, SL/TP, R/R i limitu ekspozycji na podstawie wpisanego limitu straty.
- Jeden raport JSON do ChatGPT: bieżący odczyt + audyt ostatnich 7 dni + indywidualne wyniki hipotez. Bez dodatkowego API AI.
 
### Sprawdź pomysł

- Wpisz prosty zamiar, np. „Chcę kupić BTC teraz”, „long ETH” lub „short BTC”. Spot tylko zakup x1. Short wymaga modelu kontraktu liniowego; nie oznacza sprzedaży posiadanego spotu.
- Wybierz instrument, testowaną dźwignię x1–x10 oraz hipotetyczną marżę i limit straty, w walucie kwotowania (Binance USDT, Coinbase fallback USD). Kalkulator nie zna Twojego salda. Nie zakłada równości USD i USDT.
- Po kliknięciu panel stara się pobrać świeży kurs (maksymalnie 5 min), 48 kolejnych zamkniętych godzin 1h i wolumen z tej samej pary. Dla futures także mark price i funding. Jeśli te dane są niedostępne, nie zastępuje futures kursem spot. Wynik wygasa po 5 min od kursu.
- SL: ostatnie 4 godziny, minimum odległości 3% od wejścia, bufor 0,5% od ekstremum. TP: ekstremum przedostatniego okna 24 h, tylko po właściwej stronie wejścia. Reguły są heurystyką, nie zweryfikowaną przewagą; gdy nie ma uzasadnionego TP, pokazujemy brak.
- R/R i strata są szacowane po prowizji oraz poślizgu z config.json na każdej stronie. Nominał = marża × dźwignia. Porównanie x1–x10 pokazuje, które warianty mieszczą się w zadanym limicie **szacowanej** straty przy SL; najwyższy wariant nie jest rekomendacją. Funding, luki, likwidacja i rzeczywiste koszty nie są uwzględnione w obliczeniu. Rzeczywista strata może być wyższa.
- Dla kontraktu wpisz cenę likwidacji z kalkulatora platformy dla dokładnie tego instrumentu, wejścia, marży i dźwigni. Brak ceny lub zbyt mały bufor oznacza WAIT. Nie obliczamy rzeczywistej likwidacji ani dostępności produktu. x10 to limit matematycznej analizy, nie limit prawny; instrumenty objęte limitami CFD mogą mieć niższe ograniczenia. Nie obchodź ograniczeń platformy.
- Ocena sprawdza zgodną wcześniejszą hipotezę pozycjonowania danego aktywa (maks. 45 min, to samo zamknięte okno 4h, Binance USDT), bieżący wolumen, ETF w przypadku BTC long, newsy, R/R i limit straty. Nie wymaga wzrostu/spadku ceny 4h; brak takiej hipotezy oznacza WAIT. „WARUNKI SPEŁNIONE” oznacza tylko przejście reguł; WAIT oznacza niespełniony warunek albo brak danych. SMT może zakwestionować przeciwną hipotezę, nie jest samodzielną decyzją. Żaden wynik nie jest prognozą prawdopodobieństwa ani poleceniem zawarcia transakcji.
- Formularz nie zapisuje zamiaru ani marży w bazie i nie dodaje ich do raportu do ChatGPT. Nie ma połączenia z kontem inwestycyjnym ani zleceń. API jest chronione sesją, kontrolą origin i limitem zapytań.

### Rozkład pracy

| Lokalny czas (Europe/Warsaw) | Działanie |
| --- | --- |
| Co ~30 min | Pobranie danych, sygnały, zapis hipotez, alerty |
| 07:00–09:29 | Pierwszy odczyt w oknie zapisuje poranny raport z 5 pytaniami |
| 15:30–17:59, pon–pt | Pierwszy odczyt w oknie zapisuje aktualizację popołudniową |
| 21:00–23:59 | Pierwszy odczyt w oknie zapisuje raport wieczorny |
| Niedziela wieczorem | Dodatkowe podsumowanie ostatnich 7 dni |

Nie ma ciągłego monitoringu tickowego, powiadomień push ani gwarancji uruchomienia o dokładnej godzinie. Alerty zapisują się w panelu; panel odświeża zapisane dane raz na minutę, a przycisk Odśwież nie generuje nowego odczytu. Ręczne pobranie nowych danych: GitHub → Actions → Big Money — agenci BTC → Run workflow.

## Wdrożenie (bez lokalnego terminala)

Uwaga: to **Cloudflare Workers z Static Assets** (strona WWW), nie klasyczne Pages z samym index.html. Właśnie dzięki Workerowi hasło i API są chronione po stronie serwera, a D1 przechowuje historię. Możesz używać bezpłatnego adresu workers.dev. Cloudflare Pages nie obsługuje tego pliku Worker w trybie zwykłego uploadu statycznego.

### 1. GitHub

1. Rozpakuj ZIP. Pliki `package.json`, `wrangler.toml`, foldery `agents/`, `core/`, `worker/`, `public/`, `migrations/`, `tests/` **i ukryty `.github/`** mają być bezpośrednio w głównym katalogu repozytorium.
2. Utwórz **prywatne** repozytorium, np. `big-money-btc`.
3. Prześlij wszystkie pliki (najwygodniej GitHub Desktop lub Git CLI, żeby nie zgubić ukrytego folderu `.github/workflows`). Ustaw domyślną gałąź main.
4. Sprawdź zakładkę Actions. Powinny być 4 workflow: testy, wdrożenie Cloudflare, agenci, historia wieloletnia.

### 2. Cloudflare – baza

1. Dashboard Cloudflare → Storage & databases → D1 → Create database.
2. Nazwa: `big-money-btc`.
3. Skopiuj **Database ID** (UUID), w repozytorium w `wrangler.toml` zastąp tekst `REPLACE_WITH_D1_DATABASE_ID` i zapisz commit.
4. Z dashboardu Cloudflare skopiuj swój Account ID. Upewnij się, że masz aktywowaną subdomenę Workers (workers.dev).

### 3. Zabezpieczanie połączeń

W Cloudflare: My Profile → API Tokens → Create Token. Utwórz token z uprawnieniami dla swojego konta: **Account Settings: Read, Workers Scripts: Edit, D1: Edit**. Jeśli konfiguracja konta wymaga Workers Routes: Edit, dodaj tylko to konieczne uprawnienie. Nie używaj Global API Key.

W repozytorium GitHub → Settings → Secrets and variables → Actions:

| Typ | Nazwa | Wartość |
| --- | --- | --- |
| Secret | CLOUDFLARE_API_TOKEN | Token Cloudflare |
| Variable | CLOUDFLARE_ACCOUNT_ID | ID konta Cloudflare |
| Secret | PANEL_PASSWORD | Twoje niepowtarzalne, mocne hasło (min. 12 znaków) |
| Secret | SESSION_SECRET | Losowe min. 32 znaki; niezależne od hasła |
| Secret | INGEST_TOKEN | Inne losowe min. 32 znaki; autoryzuje wyłącznie wysyłkę danych przez agentów |
| Secret, opcjonalny | COINGLASS_API_KEY | Klucz danych CoinGlass (bez klucza aplikacja działa częściowo) |

Użyj menedżera haseł do wygenerowania dwóch niezależnych losowych sekretów. Nie wpisuj ich do kodu, config.json, wrangler.toml ani do wiadomości. Użyj różnych wartości.

### 4. Wdrożenie

1. GitHub → Actions → **Wdróż panel do Cloudflare** → Run workflow.
2. Zaczekaj aż wszystkie kroki skończą się na zielono (testy, migracja, deploy, zapis sekretów). Krok deploy w logu poda adres `https://big-money-btc.TWOJA-SUBDOMENA.workers.dev`.
3. W repozytorium Settings → Secrets and variables → Actions → Variables dodaj:
   - **PANEL_URL** – pełny adres HTTPS Workera, np. `https://big-money-btc.TWOJA-SUBDOMENA.workers.dev`.
4. Otwórz adres Workera w przeglądarce. Zaloguj się hasłem PANEL_PASSWORD.
5. GitHub → Actions → **Big Money — agenci BTC** → Run workflow. Pierwsze uruchomienie może trwać kilka minut; w panelu kliknij Odśwież.
6. GitHub → Actions → **Big Money — historia wieloletnia** → Run workflow (pierwsze pobranie danych od 2021 roku może potrwać kilkadziesiąt minut). Po zakończeniu ponownie uruchom agentów lub poczekaj na następny zapis.
7. Kolejne uruchomienia będą odbywać się z harmonogramu na domyślnej gałęzi. Automatyzacja działa, gdy komputer jest wyłączony.

W panelu przed pierwszym odczytem widać pusty stan (bez wymyślonych danych). Zakładka Agenci i źródła pokazuje dostępność poszczególnych źródeł. Przed wykorzystaniem sygnałów sprawdź, czy Binance i źródła historii są dostępne z runnera. Jeżeli nie są, raport jawnie oznaczy brak danych/WAIT. Nie obchodzimy ograniczeń źródeł.

Jeśli zmienisz kod Workera lub config.json: zrób commit/push i ponownie uruchom workflow wdrożenia. Workflow agentów zawsze korzysta z kodu domyślnej gałęzi. W miarę możliwości wdrażaj zgodne zmiany w obu częściach.

### Opcja CLI

```bash
npm ci
npx wrangler login
# Jeżeli jeszcze nie utworzyłeś D1:
npx wrangler d1 create big-money-btc
# Skopiuj ID do wrangler.toml, potem:
npx wrangler d1 migrations apply DB --remote
npx wrangler deploy
npx wrangler secret put PANEL_PASSWORD
npx wrangler secret put SESSION_SECRET
npx wrangler secret put INGEST_TOKEN
```

Ten sam INGEST_TOKEN dodaj do sekretów GitHub. PANEL_URL dodaj do zmiennych GitHub. Przy użyciu CLI sekrety Cloudflare nie muszą znajdować się w GitHub poza INGEST_TOKEN i opcjonalnym COINGLASS_API_KEY.

## Architektura agentów

```text
GitHub Actions (co 30 min)
  └─ agents/run.mjs
      ├─ Market Agent          agents/market.mjs
      ├─ ETH / SMT Agent       agents/eth.mjs + core/smt.mjs
      ├─ Market Positioning  agents/positioning.mjs + core/positioning.mjs
      ├─ Derivatives Agent     agents/derivatives.mjs
      ├─ Capital / ETF Agent   agents/context.mjs
      ├─ Sentiment Agent       agents/context.mjs
      └─ News Filter + BTC Risk agents/news.mjs
            │ HTTPS + INGEST_TOKEN
            ▼
Cloudflare Worker             worker/index.mjs
      ├─ Signal Agent         core/intelligence.mjs
      ├─ Observation Audit   core/observations.mjs
      ├─ Risk & Alert Agent   core/report.mjs
      ├─ Journal Agent        core/report.mjs
      ├─ D1                  migrations/0001_init.sql + 0002_history_model.sql
      └─ login + UI           worker/auth.mjs, public/
```

## Bezpłatne dane i ograniczenia

| Metryka | Źródło | Zakres |
| --- | --- | --- |
| Spot BTC, świece, wolumen i CVD | Binance Spot public data | BTC/USDT na jednej giełdzie (fallback Coinbase BTC/USD i OKX spot taker share) |
| Spot order book | Binance / Coinbase | częściowo, w obrębie 1% ceny, zależy od liczby pobranych zleceń |
| Futures | Binance USD-M / OKX fallback | OI w BTC i USD, funding; CVD Binance jeśli dostępne |
| Pozycjonowanie BTC/ETH | Binance USD-M | OI w jednostkach aktywa, konta long/short, udział większych pozycji, historia fundingu i wolumen futures 4h |
| F&G | Alternative.me | publikacja dzienna |
| ETF | Farside publiczna tabela lub CoinGlass | sesje USA; parser HTML może przestać działać |
| Wiadomości i kryptografia | Bitcoin Core, NSA, Fed (monetary), SEC, Bitcoin Optech, CoinDesk | 5 kanałów RSS/Atom i oficjalna lista komunikatów NSA w HTML; wybrane publikacje, nie pełny internet |
| Wiele giełd, likwidacje | CoinGlass opcjonalny | plan API musi obsługiwać endpoint coins-markets |
| Mapa likwidacji | CoinGlass opcjonalny | plan z dostępem aggregated-map; intensywność nie jest USD |

CoinGlass jest opcją, nie wymogiem. Darmowa wersja **nie pokazuje pełnego rynku likwidacji ani mapy**; agent zgłasza brak zamiast tworzyć syntetyczne dane. Publiczne API mogą mieć regionalne ograniczenia (np. runner GitHub w USA), limity lub zmienić format. Ceny z USDT i USD różnią się; w panelu są oznaczone. Agenci pozyskują dane z jawnych endpointów i nie próbują omijać blokad.

Dokumentacja:
- https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#schedule
- https://developers.cloudflare.com/workers/static-assets/
- https://developers.cloudflare.com/d1/get-started/
- https://developers.cloudflare.com/workers/wrangler/configuration/
- https://developers.binance.com/en/docs/products/spot/rest-api
- https://www.okx.com/docs-v5/en/
- https://alternative.me/crypto/fear-and-greed-index/
- https://farside.co.uk/btc/
- https://docs.coinglass.com/reference/endpoint-overview

## Filtr wiadomości i ryzyko fundamentalne
 
Źródła: Bitcoin Core, NSA, Fed (monetary), SEC, Bitcoin Optech, CoinDesk. Źródło pierwotne potwierdza pochodzenie komunikatu, nie prawdziwość wszystkich twierdzeń. Relacje medialne są odseparowane, nie wpływają na sygnały; link do komunikatu nie dowodzi tezy artykułu. Filtr odrzuca złą domenę, nieprawidłową datę, duplikaty URL, wpisy starsze niż 7 dni i poza tematem. Monitoruje tylko skonfigurowane źródła, nie cały internet. Brak danych nie oznacza braku zagrożeń.
 
Nowy komunikat bezpieczeństwa Bitcoin Core (48 h) lub niedostępność tego źródła wstrzymuje potwierdzenie BUY. Publikacje o kryptografii z ostatnich 7 dni są do interpretacji. Sam komunikat ani plotka nie generuje SELL. NSA podaje dzień, bez godziny. Format źródeł może się zmienić.
 
## ETH i SMT
 
- Źródła: Binance BTC/USDT i ETH/USDT; fallback Coinbase BTC/USD i ETH/USD oraz OKX BTC/USDT i ETH/USDT. Do SMT wymagane są 28 identycznych i kolejnych zamkniętych świec 1h z tej samej giełdy i waluty.
- Siła ETH względem BTC: zmiana stosunku cen zamknięcia ETH/BTC w ostatnich 24h. Dodatnia wartość nie oznacza wzrostu ETH.
- Korelacja Pearsona z 24 godzinowych zwrotów logarytmicznych. Próg 0,6 jest arbitralnym filtrem, nie prawdopodobieństwem.
- SMT inspirowane rozbieżnością ekstremów: ostatnie 4 pełne godziny vs poprzednie 24h. Tylko jedno przebija minimum o więcej niż 0,1%, drugie go nie narusza → hipoteza wzrostowa; analogicznie dla maksimum → spadkowa. Oba naruszenia lub rozbieżność obu ekstremów nie stanowią jednoznacznego sygnału. To uproszczona, jawna definicja, nie dowód manipulacji ani aktywności instytucji.
- SMT jest oddzielną hipotezą monitorowaną dla obu aktywów; rozbieżność przeciwna scenariuszowi pozycjonowania blokuje jego potwierdzenie. ETH pozostaje obserwowanym aktywem, nie ma osobnego sygnału transakcyjnego.
 
## Pozycjonowanie przed ruchem

Główny ekran pokazuje BTC i ETH, a nie próbuje odczytać sekretnego planu jednego „Big Money”. Konta giełdowe nie są identyfikacją detalu; metryka większych pozycji nie oznacza identyfikacji funduszy, ich pełnych portfeli ani motywów.

- Agent pobiera z Binance USD-M: OI 1h i jego zmianę 4/24h w jednostkach aktywa (nie USD), proporcje kont long/short i proporcje pozycji top traderów, historię fundingu i bieżący odczyt premiumIndex, agresywny wolumen futures 4h.
- OI i proporcje kont muszą mieć ten sam znacznik godziny (maks. 2h opóźnienia). Funding musi mieć świeży czas, harmonogram 1/2/4/8 h i co najmniej 12 porównywalnych historycznych okresów w 7 dniach. Stawki są normalizowane do 8h; P10 i P90 to empiryczne progi historyczne, nie prawdopodobieństwo.
- Jawne progi początkowe z config.json: udział kont po stronie >= 60%, OI rośnie >= 1,5% w 4h, funding >= +0,01%/8h i P90 (dla longów) lub <= -0,01%/8h i P10 (shorty). Wszystkie trzy muszą być spełnione, inaczej brak kierunkowej hipotezy. Progi są heurystyką do audytu, nie wytrenowanym modelem.
- Zatłoczenie longów = podatność na możliwy long squeeze (spadek), shortów = podatność na możliwy short squeeze (wzrost). Nie jest to wyznacznik terminu. Trend może nadal trwać.
- Dodatkowe potwierdzenie: spot kontra futures, z tego samego źródła, pary USDT i zamkniętego okna 4h. Przy zatłoczeniu longów przewaga sprzedających spot >=51%, kupujących futures >=51%; odwrotnie przy shortach. Przeciwne, porównywalne SMT blokuje potwierdzenie. Niedostępne SMT nie jest dowodem.
- Dzienny Fear & Greed, proporcja pozycji większych uczestników i różnica względem udziału kont, ekstrema 24h i opcjonalna mapa CoinGlass są kontekstem, nie samodzielnymi sygnałami. Ekstrema nie dowodzą, że są tam stopy. Mapa CoinGlass jest modelem i wymaga odpowiedniego planu; brak jej nie blokuje hipotezy.
- Cena wokół komunikatu: wyłącznie oficjalna publikacja z dokładnym czasem i pełnymi świecami 1h; od zamknięcia sprzed publikacji do pierwszej pełnej godziny po publikacji. Pokazuje korelację czasową, nie przyczynowość ani ocenę dobrego/złego newsa. Nie wpływa samodzielnie na decyzję.
- Dane niepełne, mieszane lub nieaktualne pozostawiają status nieznany/WAIT. Nie obchodzimy regionalnych ograniczeń źródeł.

## Sygnały BTC

Reguły v2 opierają się na pozycjonowaniu, nie na obowiązkowym wzroście/spadku kursu 4h. BUY = możliwy short squeeze z rozbieżnością spot/futures, bez przeciwnego SMT, z kontrolą Bitcoin Core, świeżym ETF i hipotetycznym R/R >=2/SL <=12%. SELL = możliwy long squeeze z rozbieżnością spot/futures, sygnał defensywny, nie polecenie shortowania. WAIT = brak nowej hipotezy wykonawczej. ETH ma osobne hipotezy pozycjonowania, główny BUY/SELL pozostaje BTC. Stare reguły momentum v1 pozostają zapisanym benchmarkiem; różne wersje reguł w audycie są grupowane osobno.

## Ocena obserwacji
 
Co odczyt zapisujemy hipotezy: zatłoczenie przed potwierdzeniem (positioning-risk), zatłoczenie z rozbieżnością wolumenu (positioning-confirmed), benchmark trendu (trend-benchmark), kierunek BTC BUY/SELL (WAIT nie prognozuje kierunku), momentum 4h BTC/ETH, przewaga spot BTC/ETH i SMT dla obu aktywów. Wszystkie są przykładami reguł do zbadania. W tygodniowym audycie bierzemy pierwszy kierunkowy odczyt danego rodzaju, aktywa, godziny UTC, źródła i wersji reguły. Kolejne wyniki: pierwszy faktycznie zapisany porównywalny kurs z tego samego źródła i waluty w przedziale od 4/24/72 h do +90 min od czasu ceny bazowej. Rzeczywiste czasy i zmiany w JSON; brak dopasowania jest pending lub missing, nie 0. Kierunek zgodny / niezgodny / bez zmiany. Nie jest to zysk transakcyjny, nie ma kosztów, obserwacje nakładają się i nie są niezależne. Nie można z nich wyprowadzić wiarygodnego prawdopodobieństwa bez dalszych badań.
 
Raport uwzględnia również dojrzewające horyzonty z poprzednich 72 godzin przed oknem tygodniowym; archiwalne raporty mają stan na moment zapisu. Cotygodniowy raport nie zapisuje wszystkich szczegółowych zdarzeń do D1 drugi raz; połączony JSON powstaje z zapisanych odczytów i zawiera każdy oceniony horyzont. 
 
## Jak używać panelu z ChatGPT

1. Po zalogowaniu w zakładce **Rynek** wybierz **Pobierz raport do ChatGPT**.
2. Pobierz plik `big-money-raport-...json` na telefon lub komputer. Na iPhonie znajdziesz pobrany plik w aplikacji Pliki (zwykle w Pobranych).
3. W tej samej rozmowie z ChatGPT załącz plik i napisz: „Przeanalizuj raport”. Polecenie analizy i audytu jest już w JSON.

**Jeden raport — bieżąca sytuacja + ostatnie 7 dni.** Nie trzeba przygotowywać ani wysyłać osobnego tygodniowego pliku. Niedzielne podsumowania nadal są zapisywane i wyświetlane w zakładce Raporty. Każde pobranie zawiera ruchome okno 7 dni do chwili pobrania. Jeśli jest to pierwszy tydzień, audyt ma tylko rzeczywiście zebrane dane.

Struktura raportu:
- `instructions` – polecenie niezależnej analizy i audytu w języku polskim;
- `current` – odczyt BTC/ETH z timestampami, OI w jednostkach aktywa, funding, wolumen spot/futures, SMT, ETF, newsy i linki do źródeł, porównanie historyczne, decyzja i diagnostyka;
- `summary` – audyt 7 dni, liczebności i wyniki sygnałów w 4/24/72h, dane źródeł, SMT, informacje i konfiguracja reguł;
- `evidence.timeline` – zwięzłe pomiary kursu i pozycjonowania z datami oraz poprzednie 72h+90 min, gdy są potrzebne do oceny dojrzewających hipotez;
- `evidence.outcomes` – każdy oceniany horyzont i faktyczne ceny, czas pomiaru, zmiana oraz status; obie tabele mają jawne kolumny. Nie duplikujemy wszystkich surowych świec, newsów i książek zleceń dla każdego odczytu;
- `versions`, `alerts`, `reports` – identyfikacja wersji, alerty i zapisane raporty.

Raport powstaje na żądanie z chronionego API Workera. Nie wysyła nic do ChatGPT automatycznie. Nie potrzebujesz klucza OpenAI. Nie zawiera haseł, kluczy API, danych portfela ani prywatnych pomysłów transakcji. Przed oceną ChatGPT powinien sprawdzić aktualność danych oraz oddzielić fakty od hipotez. Wyniki poprzednich analiz w ChatGPT są porównywalne tylko wtedy, gdy pozostają dostępne w rozmowie lub je dołączysz.

## Koszty i ograniczenia działania

- GitHub Actions startuje 48 razy na dobę. W prywatnym repo naliczane są minuty wykonania; sprawdź swój plan, zużycie i limit. Jeżeli chcesz mniej uruchomień, zmień cron na `3 * * * *` (raz/h); wtedy aktualizacja popołudniowa nie będzie ok. 15:33, tylko przy następnym wykonaniu w oknie.
- Harmonogramy GitHub bywają opóźnione, mogą zostać pominięte; workflow biega z domyślnej gałęzi. Jeśli scheduler nie uruchamia się, sprawdź Actions, domyślną gałąź i stan repozytorium.
- Cloudflare Worker i D1 podlegają limitom planu; ten osobisty panel ma mały ruch, ale nie obiecujemy zerowych kosztów.
- Dane nie są czyszczone automatycznie. Kontroluj z czasem wielkość D1 i w razie potrzeby dodaj politykę retencji.
- Przed pierwszym użyciem weryfikuj świeżość i dostęp źródeł; narzędzie nie zarządza pieniędzmi.

### Testy lokalne

```bash
npm test
python3 -m unittest discover -s tests -p test_history.py
# Próba odczytu z Internetu bez wysłania do panelu:
node agents/run.mjs --dry-run
```

Testy wykorzystują Node.js 22+ i wbudowane sqlite. Nie potrzebują konta Cloudflare ani sekretów. Suchy przebieg zapisuje `snapshot.local.json` (ignorowany przez Git). Po wdrożeniu uruchom Actions i sprawdź diagnostykę żywych źródeł; testy offline nie potwierdzają dostępności z runnera GitHub.

### Rozwiązywanie problemów

- 503 przy wejściu: nie ustawiono jednego z wymaganych sekretów Workera lub jest za krótki.
- 500: sprawdź D1 binding, UUID i migrację; zajrzyj do logów Workers.
- Agenci 401: INGEST_TOKEN w GitHub musi być identyczny z sekretem Workera.
- Agenci 400 ze znacznikiem czasu: sprawdź aktualność odczytu i zegar runnera.
- Puste metryki: sprawdź zakładkę Agenci i źródła. Nie odblokowuj API przy pomocy niedozwolonych obejść.
- Hasło można zmienić w GitHub Secrets i ponownie wdrożyć albo przez wrangler secret put. Zmiana hasła lub SESSION_SECRET unieważnia stare sesje.

## Ważne

Nie jestem doradcą finansowym. Panel dostarcza obserwacji do samodzielnej oceny, a nie usług zarządzania kapitałem. Brak kalibrowanego prawdopodobieństwa oraz gwarancji skuteczności.

## Wieloletnie porównanie

Po pierwszym wdrożeniu (obie migracje uruchamia workflow), w GitHub Actions uruchom **Big Money — historia wieloletnia**. Nie potrzebujesz dodatkowych kluczy. Proces pobiera publiczne archiwa Binance Data Vision od 1 stycznia 2021 do ostatniego pełnego dnia UTC; pierwsze wykonanie może trwać kilka–kilkadziesiąt minut. Pobiera setki/tysiące dziennych archiwów metryk i miesięczne/dzienne świece spot, sprawdza SHA256 wydawcy, korzysta z cache GitHub. Aktualizuje model poniedziałek 04:17 UTC; po zakończeniu uruchom agenta rynku (lub poczekaj ~30 min). W razie braku wystarczającego pokrycia nie publikuje modelu i nie zastępuje wcześniejszego. Nie obchodzi ograniczeń regionalnych.

- Porównujemy obserwacje **BTCUSDT z Binance**, nie wszystkie giełdy i nie tożsamość ulicy lub funduszy. OI w jednostkach BTC z dziennych metryk, stosunek liczby kont long/short, przepływ spot z kolejnych świec 1h. Archiwalna proporcja long = ratio / (1 + ratio). Próbka metryk ma etykietę H−10 min, aby nie wykorzystać danych przyszłych niezależnie od konwencji znakowania 5 minut. Odrzucamy sprzeczne duplikaty oraz brakujące godziny; identyczne duplikaty liczymy raz. Czas spot od 2025 obsługuje mikrosekundy.
- Stałe progi: OI +1,5% w 4h, >=60% kont po stronie i >=51% agresywnego spot po przeciwnej. Finansowanie nie wchodzi do analogii, bo historyczny funding rozliczony nie jest tym samym co bieżący odczyt premiumIndex. Nadal używamy go w bieżącym sygnale. Porównanie jest uproszczone, nie kalibracją sygnału.
- Oddzielamy krach (<=−10% / 24h), wzrost (>=+10%) i pozostałe reżimy; historyczna zmiana od zamknięcia do zamknięcia jest przybliżeniem bieżącej zmiany 24h. Bierzemy pierwszą pasującą godzinę i blokujemy następne 24h w tej samej grupie. Oceniane są pierwsze dotknięcia ±3,5% w kolejnych 4/24h, nie sam kierunek zamknięcia. Jeśli obie granice w tej samej świecy, wynik niejednoznaczny.
- Liczebność próby, pokrycie, osobne lata i ostatnie 365 dni. Częstotliwości pokazujemy tylko przy co najmniej 50 epizodach, >=3 latach z epizodami, >=10 w ostatnich 365 dniach i >=90% pokrycia. Nawet przy dużej próbie są to częstotliwości, nie prawdopodobieństwo dla bieżącego dnia; różne epizody mogą być zależne. Przy małej próbie wyświetlamy liczebności bez procentów.
- Minimalny przyjmowany model obejmuje >= 3 lata i >=85% pokrycia. Starszy niż 14 dni, niekompatybilny lub nieistniejący model nie dostarcza liczb. Próg 50 i inne parametry są jawne heurystyki jakości, nie statystyczny dowód przewagi. Archiwalne dane mogą być później korygowane; wyczyszczenie cache pozwala je ponownie pobrać.
- Historia nie zmienia BUY / SELL / WAIT. Jest dodatkowym kontekstem. Zapisujemy w snapshotach te same liczebności i datę użytego modelu, które były dostępne w momencie odczytu; raport tygodniowy i połączony eksport zachowują je do audytu. Nie zapisywane są prywatne pomysły transakcji.

Lokalny test (bez uploadu): `python3 agents/history.py --start 2021-01-01 --cache .history-cache --out history-model.local.json`. Nie wrzucaj archiwów do repozytorium. Dokumentacja publicznych archiwów: https://github.com/binance/binance-public-data.


### Aktualizacja 1.8.5 — Bybit jako niezależne źródło

- OKX jest pierwszym źródłem pozycjonowania BTC i ETH; Binance Futures pozostaje awaryjnym źródłem, Binance Spot i archiwum pozostają bez zmian. Osobny Bybit V5 pobiera publiczne dane kont, OI (ilość, nie wartość USD) i funding normalizowany do 8 h z oficjalnego hosta api.bytick.com; bez sekretów i uprawnień tradingowych.
- Panel wyświetla rozwijane porównanie Bybit: stronę kont według istniejącego progu, znak fundingu oraz kierunek OI 4h. Konto nie oznacza kapitału. Zgodność to obserwacja, nie gwarancja sygnału. Porównujemy OI i konta z identycznych godzin, funding z odczytów oddalonych najwyżej o 5 min. Braki i rozbieżności nie są uśredniane.
- Progi i reguły BUY / SELL / WAIT, historyczny model Binance oraz audyt wyników pozostają bez zmian. Eksport obejmuje dane Bybit, porównanie dla BTC/ETH i rozkład statusów w tygodniu. Stare snapshoty nie wymagają migracji.
- Żółta ikona karty przeglądarki działa również na stronie logowania; pozostałe zasoby i dane nadal wymagają hasła.
- Wgraj zmienione pliki zachowując ścieżki. Poczekaj na automatyczny deploy Cloudflare i testy GitHub, następnie uruchom raz „Big Money — agenci BTC” lub poczekaj na następny zaplanowany odczyt. Workflow historii, D1, domena i istniejące sekrety pozostają bez zmian. Brak ręcznego deployu z Actions.

### Aktualizacja 1.8.6 — Gate + Bitget

- Zamiast niedostępnego na runnerach Bybit agent pobiera publiczne statystyki kontraktów BTC/ETH z Gate (2 żądania na aktywo). Przy niekompletnym odczycie Gate próbuje Bitget dla danego aktywa. Odpytywanie Bitget jest sekwencyjne (limit endpointu proporcji kont: 1/s/IP). Nie łączymy wartości z różnych giełd w jeden odczyt; jeśli oba źródła są niepełne, zachowujemy bardziej kompletny odczyt z informacją o brakach. Nie wymaga konta, dodatkowych sekretów ani klucza API.
- Gate: proporcje kont i większych pozycji, OI w liczbie kontraktów (zmiany 4h/24h liczone w tych samych jednostkach), wskazywany funding w przeliczeniu na 8h z czasem pobrania. Bitget: proporcja kont, OI w jednostkach aktywa, funding 8h. Wartości historyczne OI z dokładnie tych samych serii; brakujące godziny nie są interpolowane. Większe pozycje nie są utożsamiane z pozycjami instytucji. Nie ma agregacji map likwidacji.
- Porównanie Gate/Bitget z głównym OKX (awaryjnie Binance Futures) jest kontrolą opisową: strona kont według dotychczasowego progu, znak fundingu oraz znak zmiany OI 4h. Konto nie jest jednostką kapitału. Godziny kont i OI muszą się zgadzać; funding najwyżej 5 min różnicy czasów odczytu. Raport pokazuje konkretną giełdę i znaczniki czasu, a rozkład statusów również osobno dla każdego źródła. Dane Bybit z poprzednich odczytów zachowują własne pola i nie są przypisywane do Gate. Nie wymaga migracji D1.
- Nie zmieniono reguł BUY / SELL / WAIT, modelu historycznego, częstotliwości odczytów ani metodologii audytu. Najpierw zbieramy dane; nie stroimy progów według pojedynczego odczytu.
- Wgraj wszystkie pliki aktualizacji z ZIP, zachowując ścieżki. Poczekaj na zielone testy i deploy Cloudflare z integracji GitHub. Następnie raz uruchom **Big Money — agenci BTC**. Historii nie trzeba uruchamiać ponownie. Workflow „Big Money — test innych giełd” może pozostać jako ręczna diagnostyka (nie ma harmonogramu).
- Dokumentacja: https://www.gate.com/docs/developers/apiv4/en/futures/ i https://www.bitget.com/docs/catalog/market/derivatives.
