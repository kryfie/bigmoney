# Big Money v1.9.3 · Intraday

To rozszerzenie Big Money BTC v1.8.6 z naprawą harmonogramu v3. Nie jest nową stroną, nowym botem ani automatem tradingowym. Zachowuje dotychczasowe agenty, D1, historię, reguły i GitHub Actions.

## Aktualizacja v1.9.3 (z v1.9.2)

1. Rozpakuj ZIP w głównym katalogu istniejącego repo bigmoney, zachowując ścieżki folderów. Zastąp pliki o tych samych nazwach.
2. GitHub Desktop: Commit to main, Push origin.
3. Zaczekaj na automatyczny deploy Cloudflare Workers & Pages → big-money-btc → Deployments → Ready.
4. Odśwież panel Ctrl+F5, otwórz Intraday. Jeśli monitoring był włączony, pozostanie włączony. W ciągu 1–2 minut sprawdź świeżość danych i oba instrumenty.
5. Bez zmian Wrangler, D1, Durable Object, kluczy, tokenów i workflow. Nie trzeba uruchamiać Actions. Główny panel Rynek nie jest modyfikowany.

## Źródła i logika

- OKX BTC-USDT-SWAP / ETH-USDT-SWAP: zamknięte świece M1 (confirm=1), z których powstają kompletne M5 i M15. Cena to ostatnie zamknięcie kontraktu, nie cena tickowa ani mark price. Poziomy i sygnały dotyczą tych samych instrumentów.
- OKX Rubik: kupujący/sprzedający spot (wszystkie pary danego aktywa) i kontrakt USDT-SWAP, oba w zamkniętych 5-minutowych przedziałach. Porównujemy wyłącznie zgodne czasy (zmiana trybu z kroczącego okna 5m). Maksymalny wiek przedziału 8 min; gdy nie ma flow futures, test rozbieżności może użyć poprzedniego przedziału spot. Nie wymyślamy udziału kupujących ze świec. Binance nie jest wywoływany w Intraday.
- OKX: historia OI (liczba kontraktów), udział kont long/short, przedziały 5m. Gate jako niezależna kontrola i fallback, OI w kontraktach w 1m oraz faktyczne likwidacje w USDT z tej giełdy — brak globalnej mapy likwidacji.
- WATCH → M1 BREAK → CONFIRMED. Poziomy wyliczone z wcześniejszych zamkniętych M5 i zamrożone w epizodzie. Potwierdzenie wymaga zamkniętej M5, późniejszej zamkniętej M1 z nieudanym retestem oraz odpowiedniego przepływu spot z przedziału zamykającego się nie wcześniej niż retest (może to oznaczać oczekiwanie do kolejnego M5). Reguły symetryczne dla LONG i SHORT; M15 pokazuje kontekst.
- Brak nieprzerwanych danych lub przeciwne przekroczenie poziomu powoduje unieważnienie; timeouty chronią przed stale obowiązującymi hipotezami. Nie ma cofania się do przeszłości i wymyślania alertów, ani wyznaczania prawdopodobieństwa bez kalibracji.
- Audyt: oddzielne zdarzenia WATCH, BREAK i CONFIRMED; ruch ceny tego samego instrumentu od zapamiętanego zamknięcia M1 do dokładnego zamknięcia po 5/15/30/60 min, z modelowym kosztem 0,10 pp. Brak świecy oznacza brak wyniku, nie zero. JSON obejmuje minutowe obserwacje oraz pełny dziennik ostatnich 7 dni. Nie jest to backtest PnL ani symulacja zleceń. Stare zapisy Binance pozostają w historii; aktywne epizody z innego instrumentu są unieważniane. Audyt Binance nie jest uzupełniany cenami OKX; oczekujące oceny bez właściwego źródła będą oznaczone jako brak. Podsumowanie OKX nie miesza wyników obu instrumentów.
- Zakładka pokazuje jadące na żywo z serwera (odświeżane) hipotezy; bez kluczy giełdowych i bez zawierania transakcji.

## Odporność na limity API

- **Cena OKX: jedno stałe połączenie WebSocket w istniejącym Durable Object**, publiczny kanał candle1m pod wss://ws.okx.com/ws/v5/business, subskrypcja BTC-USDT-SWAP i ETH-USDT-SWAP. Tylko zamknięte świece (confirm=1). REST cenowy jest rezerwą w razie niedostępności strumienia oraz do uzupełniania historii co najmniej 10 min między próbami, z respektowaniem istniejącego cooldown. Oba transporty dotyczą tego samego instrumentu. Gate i pełne przedziały 5m są pobierane jak wcześniej. Zapis świec jest ograniczony do ostatnich 300. Wstrzymanie monitoringu zamyka WebSocket.
- Pamięć źródeł i limity są trwałe w istniejącym DO. Dane z opóźnionej pamięci giełdy nie cofają czasu ostatniej zamkniętej świecy.
- Pierwsze zapytania BTC i ETH są od siebie oddalone o co najmniej 2,2 s. Kolejność aktywów jest naprzemienna.
- Błąd HTTP 429 lub OKX 50011 wstrzymuje próby na danym endpointcie dla obu aktywów, zgodnie z Retry-After (jeśli podane) i rosnącą przerwą od 1 do 15 min. Nie obchodzimy limitu innym adresem. Po upływie przerwy działa ponowna próba.
- Ostatnia znana cena i wykres nie znikają w razie chwilowego błędu; są oznaczone jako nieaktualne. Brak ceny nie ukrywa dostępnych danych spot/futures. Na niepełnej lub nieważnej cenie nie powstają nowe sygnały.
- Przy działającym WS i kompletnej historii brak cyklicznych zapytań REST o ceny. Po dłuższej luce lub odmowie REST odbudowa zakresu poprzednich M5 zajmuje ok. 35–39 min od pierwszej pełnej świecy (M15 kontekst ostatnich 4 świec może wymagać dłużej). Gdy połączenie zaniknie, mechanizm heartbeat, ping/pong i backoff umożliwia wznowienie. Nie ma gwarancji dostępności z produkcyjnego Cloudflare.

## Cloudflare i koszty

Próby co minutę przez pojedynczy SQLite-backed Durable Object (INTRADAY). Alarm sam ustawia kolejną próbę, istniejący cron co 10 min dodatkowo sprawdza jego żywotność. Stary harmonogram GitHub pozostaje niezależny.

Ta aktualizacja nie zmienia migracji DO ani tabel D1. Bez zmian sekretów. Brak płatnego API. Plan Free ma limity współdzielone w ramach konta. Przy 1440 alarmach dziennie i dwóch aktywach spodziewane wykorzystanie jest niewielkie względem limitu żądań DO; rzeczywisty czas przetwarzania i wykorzystanie SQLite należy obserwować. Stały wychodzący WebSocket nie hibernuje. Przy jednym DO i 128 MB maksymalna teoretyczna dobowa alokacja to ok. 11 059 GB-s, z limitu bezpłatnego 13 000 GB-s/dzień (ok. 85%, współdzielone na koncie). Monitoruj Cloudflare Usage; nie przełączamy planu ani nie aktywujemy płatnych usług. Przekroczenie limitów może zatrzymać odczyty. Cloudflare nie gwarantuje punktualności co do sekundy, a API giełd mogą ograniczać dostęp geograficznie lub opóźniać dane. Skontroluj pierwsze działanie obu aktywów i częstotliwość alarmów na produkcji.

Dokumentacja: https://developers.cloudflare.com/durable-objects/platform/pricing/ oraz https://developers.cloudflare.com/durable-objects/platform/limits/.

## Walidacja

- npm test (testy istniejące + Intraday; parser, etapy, brak danych, audyt, SQLite, autoryzacja)
- python3 -m unittest discover -s tests -p test_history.py
- npx wrangler deploy --dry-run (bez wdrażania)
- Rzeczywisty WebSocket OKX: subskrypcja obu swapów w jednym połączeniu, potwierdzone zamknięte świece confirm=1. Test poza produkcyjnym Cloudflare. Testy rozłączenia, ponownego połączenia, heartbeat, walidacji zamknięcia świecy, luki i REST ograniczonego podczas działającego WS.
- Testy symulowanych błędów HTTP 429 i OKX 50011, respektowania Retry-After, przechowywania ceny i wykresu bez sygnału, ponownego użycia danych 5m, niezależnych źródeł i powrotu do działania. Nie jest to potwierdzenie rentowności ani gwarancja dostępności API.
- Produkcyjne działanie odczytów i dostępność API wymagają potwierdzenia w panelu po deployu. Nie wdrażano ani nie zmieniano repozytorium zdalnego.
