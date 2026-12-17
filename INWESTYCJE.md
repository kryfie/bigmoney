# Big Money 2.1.0

## Aktualizacja

1. Rozpakuj ZIP. Zastąp pliki w głównym katalogu dotychczasowego repozytorium. Zachowaj swoje ustawienia D1, sekrety i ewentualne lokalne modyfikacje. Uwzględnij katalog .github.
2. Po zatwierdzeniu zmian otwórz GitHub Actions → Wdróż panel do Cloudflare → Run workflow na właściwej gałęzi. Sam push uruchamia testy. Istniejąca instalacja nie potrzebuje nowej bazy ani dodatkowych sekretów.
3. Po wdrożeniu przeładuj stronę. Sprawdź daty przy aktywach i status monitoringu. Otwórz Intraday → Sprawdź ostatnie 7 dni. Po przerwie w monitorowaniu nie uzupełniamy braków fikcyjnymi cenami.

## Intraday

Reguły wykrywania pozostają w wersji intraday-1.1. WATCH i M1 BREAK są etapami obserwacji. Nowy test uwzględnia wyłącznie CONFIRMED. Nie zmienialiśmy progów na podstawie pojedynczego tygodnia. Symulator nie handluje.

- Wybierz eksporty Intraday JSON z kolejnych tygodni w jednym oknie. Import jest lokalny. Nowsze raporty mają pierwszeństwo. Zachowuj kopie przed upływem siedmiu dni retencji.
- Cena sygnału i koszt 0,10% odtwarzają metodę starego audytu. Domyślna symulacja używa kolejnego zamknięcia M1 i 0,15% łącznych kosztów, przykładowego założenia do zmiany. Koszt wprowadź w procentach całego nominału na pełny obrót.
- Stały czas liczymy od wejścia, nawet po unieważnieniu. Wiersz „Koniec sygnału” używa INVALIDATED lub EXPIRED z tego samego epizodu. Opóźnienie obowiązuje również przy wyjściu. Braki dokładnych minut i epizody zakończone przed wejściem są wykluczane z danego wariantu.
- Porównaj medianę, średnią bez najlepszego wyniku i liczbę braków. Wyniki odnoszą się do nominału. Nie obejmują fundingu, intraminutowych SL/TP, mark price, wymogów depozytowych, likwidacji ani limitów równoczesnych pozycji. Nie sumuj procentów jako wyniku portfela.
- Kalkulator zakłada liniowy kontrakt USDT i osobny depozyt isolated. Planowana strata = depozyt × dźwignia × (ruch do stopu + łączne koszty) / 100. Realna strata może być wyższa.
- Zamroź parametry przed kolejnym okresem oceny. Nie wybieraj po fakcie najlepszego czasu przetrzymania. Weryfikuj osobno kierunki, aktywa i wersje. Opisane testy nie dowodzą rentowności.

## Inwestycje

Worker pobiera dzienne dane po otwarciu widoku. Główne źródło to Coin Metrics Community API, dalej archiwum Coin Metrics, następnie odrębna seria Binance USDT. Zasoby są chronione sesją. Braki on-chain blokują pełną ocenę. USD, USDT i USDC mogą różnić się kursem. Brak automatycznej wymiany między walutami.

- Zamknięte dni UTC, ciągła końcowa seria. Po 72 godzinach od początku ostatniego dnia ocena jest wstrzymywana. Kliknij odświeżanie w zakładce. Własny CSV obowiązuje do kolejnego pobrania. Pliki muszą zawierać dane jednego aktywa w USD.
- SMA50 i SMA200 opisują trend. SMA200 tygodni obejmuje niedziele. MVRV = kapitalizacja rynkowa / zrealizowana. Z kapitalizacji i MVRV można odtworzyć kapitalizację zrealizowaną. Realized Price = kapitalizacja zrealizowana / podaż. NUPL = 1 − 1/MVRV. Z = różnica kapitalizacji / odchylenie standardowe kapitalizacji rynkowej od początku dostępnej serii (minimum 365 obserwacji). Opłaty ETH przeliczane z jednostek natywnych według dziennej ceny są przybliżeniem.
- Autorska skala wyceny łączy MVRV i cenę względem SMA200 tygodni. Obie miary zależą od ceny. Nie stanowią niezależnego potwierdzenia. Identyczne progi BTC i ETH są założeniem eksperymentalnym. Podaż, opłaty i aktywność L1 nie wyczerpują fundamentów ETH.
- Testy obejmują oddzielne okresy 90, 365 i 1095 dni. W każdym teście wybór pierwszej daty wpływa na wyniki. To opis historyczny z danymi mogącymi podlegać rewizji, bez walidacji na przyszłych danych. Nie jest to prognoza na 10 lat.
- Portfel startuje pusty. Wpisz faktyczne ilości i pełne koszty. Nie wpisuj haseł ani kluczy. Średnia cena = suma wydatków / suma ilości. Aktualizuj wolne saldo ręcznie. Portfel jest lokalny dla danego profilu i domeny. Wylogowanie nie usuwa wpisów. Eksport JSON zawiera prywatne dane i nie trafia do repozytorium. Nie ma automatycznego importu kopii portfela.

Źródła i opis usług

- https://docs.coinmetrics.io/
- https://github.com/coinmetrics/data
- https://data-api.binance.vision/
- https://www.okx.com/en-eu/help/frequently-issues-of-contracts-for-compulsory-liquidation
