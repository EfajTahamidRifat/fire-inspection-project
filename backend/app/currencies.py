"""ISO 4217 currencies the owner can choose, and how money is printed on PDFs and emails.

The web app formats money with the browser (Intl). This module only covers server-made
documents, so it uses symbols every PDF font has ($ £ € ¥) and the ISO code for the rest
("AED 1,250.00"), which is how most businesses write those currencies on invoices anyway.
"""

from decimal import ROUND_HALF_UP, Decimal

# Active ISO 4217 codes (no fund or precious-metal codes).
CURRENCIES = frozenset(
    """AED AFN ALL AMD AOA ARS AUD AWG AZN BAM BBD BDT BHD BIF BMD BND BOB BRL BSD BTN BWP BYN BZD
    CAD CDF CHF CLP CNY COP CRC CUP CVE CZK DJF DKK DOP DZD EGP ERN ETB EUR FJD FKP GBP GEL GHS GIP
    GMD GNF GTQ GYD HKD HNL HTG HUF IDR ILS INR IQD IRR ISK JMD JOD JPY KES KGS KHR KMF KPW KRW KWD
    KYD KZT LAK LBP LKR LRD LSL LYD MAD MDL MGA MKD MMK MNT MOP MRU MUR MVR MWK MXN MYR MZN NAD NGN
    NIO NOK NPR NZD OMR PAB PEN PGK PHP PKR PLN PYG QAR RON RSD RUB RWF SAR SBD SCR SDG SEK SGD SHP
    SLE SOS SRD SSP STN SVC SYP SZL THB TJS TMT TND TOP TRY TTD TWD TZS UAH UGX USD UYU UZS VED VES
    VND VUV WST XAF XCD XCG XOF XPF YER ZAR ZMW ZWG""".split()
)

_ZERO_DECIMALS = frozenset("BIF CLP DJF GNF ISK JPY KMF KRW PYG RWF UGX VND VUV XAF XOF XPF".split())
_THREE_DECIMALS = frozenset("BHD IQD JOD KWD LYD OMR TND".split())
_SYMBOLS = {"USD": "$", "AUD": "$", "CAD": "$", "NZD": "$", "SGD": "$", "HKD": "$", "GBP": "£", "EUR": "€", "JPY": "¥"}


def is_valid(code: str) -> bool:
    return code in CURRENCIES


def decimals(code: str) -> int:
    return 0 if code in _ZERO_DECIMALS else 3 if code in _THREE_DECIMALS else 2


def money_formatter(code: str):
    places = decimals(code)
    quantum = Decimal(1).scaleb(-places)
    prefix = _SYMBOLS.get(code, f"{code} ")

    def money(v) -> str:
        amount = Decimal(v).quantize(quantum, rounding=ROUND_HALF_UP)
        sign = "-" if amount < 0 else ""
        return f"{sign}{prefix}{abs(amount):,.{places}f}"

    return money
