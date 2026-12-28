// Display-only gold quotes and candles. Attach to one dedicated demo chart.
#property version "1.01"
#property indicator_chart_window
#property indicator_plots 0
#property indicator_buffers 0

const string target="GoldDemoFeed-v1.json";
const string pending="GoldDemoFeed-v1.tmp";
long login=0;
string server="";
long last_written=0;
int digits=0;
string previous="";

void Status(const string text)
{
   if(previous!=text) Print("GoldDemoFeed: ",text);
   previous=text;
}

bool IsDemo()
{
   return AccountInfoInteger(ACCOUNT_TRADE_MODE)==ACCOUNT_TRADE_MODE_DEMO
      && AccountInfoInteger(ACCOUNT_LOGIN)==login && login>0
      && AccountInfoString(ACCOUNT_SERVER)==server && server!=""
      && TerminalInfoInteger(TERMINAL_CONNECTED)
      && !MQLInfoInteger(MQL_TESTER)
      && (_Symbol=="XAUUSD" || _Symbol=="XAUUSD.demo" || _Symbol=="XAUUSDm" || _Symbol=="GOLD")
      && SymbolInfoString(_Symbol,SYMBOL_CURRENCY_BASE)=="XAU"
      && SymbolInfoString(_Symbol,SYMBOL_CURRENCY_PROFIT)=="USD";
}

int OnInit()
{
   if(AccountInfoInteger(ACCOUNT_TRADE_MODE)!=ACCOUNT_TRADE_MODE_DEMO)
   {
      Status("Demo account required.");
      return INIT_FAILED;
   }
   login=AccountInfoInteger(ACCOUNT_LOGIN);
   server=AccountInfoString(ACCOUNT_SERVER);
   digits=(int)SymbolInfoInteger(_Symbol,SYMBOL_DIGITS);
   if(!IsDemo() || digits<0 || digits>8)
   {
      Status("Attach to a connected demo XAU/USD chart with a supported symbol.");
      return INIT_FAILED;
   }
   if(!EventSetTimer(1)) return INIT_FAILED;
   Status("Waiting for demo quotes and candle history.");
   return INIT_SUCCEEDED;
}

void OnDeinit(const int reason)
{
   EventKillTimer();
}

int OnCalculate(const int rates_total,const int prev_calculated,const int begin,const double &price[])
{
   return rates_total;
}

string Price(const double value)
{
   return "\""+DoubleToString(value,digits)+"\"";
}

string SeriesJson(const ENUM_TIMEFRAMES tf,const long offset)
{
   MqlRates rows[];
   int count=CopyRates(_Symbol,tf,0,49,rows);
   if(count<2 || !SeriesInfoInteger(_Symbol,tf,SERIES_SYNCHRONIZED)) return "";
   string result="[";
   for(int i=0;i<count;i++)
   {
      if(i>0) result+=",";
      result+="["+IntegerToString((long)rows[i].time-offset)+","+Price(rows[i].open)+","+
         Price(rows[i].high)+","+Price(rows[i].low)+","+Price(rows[i].close)+","+
         IntegerToString(rows[i].tick_volume)+"]";
   }
   return result+"]";
}

void OnTimer()
{
   // Keep polling through a network outage. Never rebind the original identity.
   if(!TerminalInfoInteger(TERMINAL_CONNECTED) ||
      AccountInfoInteger(ACCOUNT_LOGIN)<=0 || AccountInfoString(ACCOUNT_SERVER)=="")
   {
      Status("Disconnected. Waiting for the original demo account.");
      return;
   }
   if(AccountInfoInteger(ACCOUNT_LOGIN)!=login || AccountInfoString(ACCOUNT_SERVER)!=server ||
      AccountInfoInteger(ACCOUNT_TRADE_MODE)!=ACCOUNT_TRADE_MODE_DEMO)
   {
      Status("Account changed. Feed stopped. Verify demo account and reattach.");
      EventKillTimer();
      return;
   }
   if(!IsDemo())
   {
      Status("Waiting for verified demo symbol and connection.");
      return;
   }
   MqlTick tick;
   if(!SymbolInfoTick(_Symbol,tick) || tick.bid<=0 || tick.ask<tick.bid || tick.time_msc<=last_written) return;
   long offset=(long)MathRound((double)(TimeTradeServer()-TimeGMT())/900.0)*900;
   long utc=tick.time_msc-offset*1000;
   if(MathAbs((double)(utc-(long)TimeGMT()*1000))>3000)
   {
      Status("Waiting for a fresh quote. Check the market session and Mac clock.");
      return;
   }
   string m5=SeriesJson(PERIOD_M5,offset);
   string m15=SeriesJson(PERIOD_M15,offset);
   string h1=SeriesJson(PERIOD_H1,offset);
   string h4=SeriesJson(PERIOD_H4,offset);
   if(m5=="" || m15=="" || h1=="" || h4=="")
   {
      Status("Loading M5, M15, H1 and H4 history.");
      return;
   }
   string body="{\"version\":1,\"mode\":\"DEMO\",\"source\":\"DEMO_BROKER\",\"symbol\":\""+_Symbol+
      "\",\"digits\":"+IntegerToString(digits)+",\"offset\":"+IntegerToString(offset)+
      ",\"timeMs\":"+IntegerToString(utc)+",\"bid\":"+Price(tick.bid)+",\"ask\":"+Price(tick.ask)+
      ",\"series\":{\"M5\":"+m5+",\"M15\":"+m15+",\"H1\":"+h1+",\"H4\":"+h4+"}}";
   if(!IsDemo()) return;
   int file=FileOpen(pending,FILE_WRITE|FILE_TXT|FILE_ANSI,0,CP_UTF8);
   if(file==INVALID_HANDLE){Status("Cannot open local feed file.");return;}
   uint written=FileWriteString(file,body);
   FileClose(file);
   if(written!=(uint)StringLen(body) || !IsDemo() || !FileMove(pending,0,target,FILE_REWRITE))
   {
      Status("Local snapshot was not published.");
      return;
   }
   last_written=tick.time_msc;
   Status("Publishing demo chart locally. Trading disabled in this indicator.");
}
