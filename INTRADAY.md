# Big Money v1.9.0 · Intraday

To rozszerzenie Big Money BTC v1.8.6 z naprawą harmonogramu v3. Nie jest nową stroną, nowym botem ani automatem tradingowym. Zachowuje dotychczasowe agenty, D1, historię, reguły i GitHub Actions.

## Instalacja (jednorazowo)

1. Rozpakuj zawartość ZIP w głównym katalogu **istniejącego repo** bigmoney; zachowaj ścieżki folderów. Zastąp pliki o tych samych nazwach. Nie usuwaj istniejących plików.
2. Jeśli masz lokalnie inne ustawienia wrangler.toml, zachowaj właściwy identyfikator D1 i sekrety/zmienne ustawione na Cloudflare; dopisz tylko sekcje durable_objects.bindings i migrations z paczki. Dostarczona wersja bazuje na ostatniej poprawce harmonogramu v3.
3. GitHub Desktop: Commit to main, Push origin.
4. Odczekaj, aż Cloudflare Workers & Pages → big-money-btc → Deployments pokaże **Ready** dla nowego commita. Jeżeli używasz automatycznego Cloudflare Git build, nie uruchamiaj dodatkowego workflow wdrożeniowego.
5. Otwórz dotychczasowy panel, Ctrl+F5, zakładka **Intraday**, kliknij **Włącz monitoring**. Jest to trwałe ustawienie w osobnej bazie DO, nie jednorazowe pobranie.
6. W ciągu ok. 1–2 minut sprawdź stan BTC i ETH, czasy źródeł i następny odczyt. W razie problemu zajrzyj do szczegółów źródeł i Cloudflare Observability. Nie trzeba uruchamiać workflow agenci BTC ani historia wieloletnia dla Intraday.
7. Opcjonalnie kliknij Włącz powiadomienia i przyznaj przeglądarce zgodę. Dziennik działa także bez otwartej strony, lecz standardowe powiadomienia tej wersji wymagają otwartej karty panelu (również innej zakładki w panelu). Nie używa Web Push/Telegrama.

## Źródła i logika

- Binance spot (market-data-only endpoint, publiczny fallback Binance): zamknięte M1, z których powstają wyrównane czasowo kompletne M5 i M15. Cena to ostatnie zamknięcie M1, nie cena tickowa.
- Binance USD-M futures: taker-buy quote volume M1 (opcjonalne). Gdy nie ma danych futures, reguła rozbieżności może użyć zmiany udziału kupujących spot względem poprzednich 5 minut.
- OKX: historia OI (liczba kontraktów), udział kont long/short, przedziały 5m. Gate jako niezależna kontrola i fallback, OI w kontraktach w 1m oraz faktyczne likwidacje w USDT z tej giełdy — brak globalnej mapy likwidacji.
- WATCH → M1 BREAK → CONFIRMED. Poziomy wyliczone z wcześniejszych zamkniętych M5 i zamrożone w epizodzie. Potwierdzenie wymaga zamkniętej M5, późniejszej zamkniętej M1 z nieudanym retestem oraz odpowiedniego przepływu spot. Reguły symetryczne dla LONG i SHORT; M15 pokazuje kontekst.
- Brak nieprzerwanych danych lub przeciwne przekroczenie poziomu powoduje unieważnienie; timeouty chronią przed stale obowiązującymi hipotezami. Nie ma cofania się do przeszłości i wymyślania alertów, ani wyznaczania prawdopodobieństwa bez kalibracji.
- Audyt: oddzielne zdarzenia WATCH, BREAK i CONFIRMED; ruch ceny spot od zapamiętanego zamknięcia M1 do dokładnego zamknięcia po 5/15/30/60 min, z modelowym kosztem 0,10 pp. Brak świecy oznacza brak wyniku, nie zero. JSON obejmuje minutowe obserwacje oraz pełny dziennik ostatnich 7 dni. Nie jest to backtest PnL ani symulacja zleceń.
- Zakładka pokazuje jadące na żywo z serwera (odświeżane) hipotezy; bez kluczy giełdowych i bez zawierania transakcji.

## Cloudflare i koszty

Próby co minutę przez pojedynczy SQLite-backed Durable Object (INTRADAY). Alarm sam ustawia kolejną próbę, istniejący cron co 10 min dodatkowo sprawdza jego żywotność. Stary harmonogram GitHub pozostaje niezależny.

Nowa migracja DO jest deklarowana w wrangler.toml; nie trzeba tworzyć tabel D1 ręcznie. Bez zmian sekretów. Brak płatnego API. Plan Free ma limity współdzielone w ramach konta. Przy 1440 alarmach dziennie i dwóch aktywach spodziewane wykorzystanie jest niewielkie względem limitu żądań DO; rzeczywisty czas przetwarzania i wykorzystanie SQLite należy obserwować. Przekroczenie limitów może zatrzymać odczyty. Cloudflare nie gwarantuje punktualności co do sekundy, a API giełd mogą ograniczać dostęp geograficznie lub opóźniać dane. Skontroluj pierwsze działanie obu aktywów i częstotliwość alarmów na produkcji.

Dokumentacja: https://developers.cloudflare.com/durable-objects/platform/pricing/ oraz https://developers.cloudflare.com/durable-objects/platform/limits/.

## Walidacja

- npm test (testy istniejące + Intraday; parser, etapy, brak danych, audyt, SQLite, autoryzacja)
- python3 -m unittest discover -s tests -p test_history.py
- npx wrangler deploy --dry-run (bez wdrażania)
- Test z zapisanym rzeczywistym odczytem API: BTC SHORT WATCH, ETH WAIT. Nie stanowi potwierdzenia rentowności.
- Produkcyjne działanie odczytów i dostępność API wymagają potwierdzenia w panelu po deployu. Nie wdrażano ani nie zmieniano repozytorium zdalnego.
