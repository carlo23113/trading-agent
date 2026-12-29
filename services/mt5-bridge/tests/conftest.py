from types import SimpleNamespace as NS
from unittest.mock import Mock
import pytest

now = 1800000001000


@pytest.fixture
def mt() -> Mock:
    client = Mock(
        spec=[
            "account_info",
            "terminal_info",
            "symbol_info",
            "symbol_info_tick",
            "copy_rates_from_pos",
            "positions_get",
            "orders_get",
            "order_check",
            "order_send",
            "order_calc_margin",
            "order_calc_profit",
            "history_deals_get",
            "history_orders_get",
            "ACCOUNT_MARGIN_MODE_RETAIL_HEDGING",
            "SYMBOL_TRADE_MODE_FULL",
            "SYMBOL_TRADE_EXECUTION_MARKET",
            "ORDER_TYPE_BUY",
            "ORDER_TYPE_SELL",
            "TRADE_ACTION_DEAL",
            "ORDER_TIME_GTC",
            "ORDER_FILLING_FOK",
            "DEAL_ENTRY_IN",
            "DEAL_ENTRY_OUT",
            "ORDER_STATE_CANCELED",
            "ORDER_STATE_FILLED",
            "ORDER_STATE_PLACED",
            "ORDER_STATE_PARTIAL",
            "ORDER_STATE_REJECTED",
            "ORDER_STATE_EXPIRED",
            "TIMEFRAME_M5",
            "ACCOUNT_TRADE_MODE_DEMO",
        ]
    )
    client.ACCOUNT_TRADE_MODE_DEMO = 0
    client.TIMEFRAME_M5 = 5
    client.account_info.return_value = NS(
        login=123,
        server="sandbox",
        trade_mode=0,
        currency="USD",
        equity=20,
        balance=20,
        margin_free=20,
        margin=0,
    )
    client.terminal_info.return_value = NS(connected=True)
    client.positions_get.return_value = ()
    client.orders_get.return_value = ()
    client.symbol_info.return_value = NS(
        name="XAUUSD.demo",
        currency_base="XAU",
        currency_profit="USD",
        visible=True,
        digits=2,
        point=0.01,
        trade_tick_size=0.01,
        trade_tick_value=1,
        trade_contract_size=12,
        volume_min=0.01,
        volume_max=1,
        volume_step=0.01,
        trade_stops_level=0,
        trade_freeze_level=1,
        filling_mode=3,
        currency_margin="USD",
    )
    client.symbol_info_tick.return_value = NS(time_msc=now - 100, bid=100, ask=101)
    client.copy_rates_from_pos.return_value = [
        dict(
            time=1800000000 - 300,
            open=99,
            low=98,
            high=102,
            close=100,
            spread=2,
            tick_volume=5,
        )
    ]
    return client
