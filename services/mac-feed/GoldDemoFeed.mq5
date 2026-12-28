// Display-only gold quotes and candles. Attach to one dedicated demo chart.
#property version "1.02"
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

string SeriesJson(const ENUM_TIMEFRAMES tf,const long offset,const int shift=0,const int limit=49)
{
   MqlRates rows[];
   int count=CopyRates(_Symbol,tf,shift,limit,rows);
   if(count<1 || (limit==49 && shift==0 && count<2) || !SeriesInfoInteger(_Symbol,tf,SERIES_SYNCHRONIZED)) return "";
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

// History uses an independent bounded request. No arbitrary filenames or symbols.
void HistoryPage(const long offset)
{
   static string done="";
   const string request="GoldDemoHistory-v1.txt";
   if(!FileIsExist(request)) return;
   int f=FileOpen(request,FILE_READ|FILE_TXT|FILE_ANSI);
   if(f==INVALID_HANDLE) return;
   if(FileSize(f)>96){FileClose(f);return;}
   string parts[];
   int fields=StringSplit(FileReadString(f),'|',parts);
   FileClose(f);
   if(fields!=4 || parts[0]==done || StringLen(parts[0])!=32 ||
      MathAbs((double)((long)TimeGMT()-StringToInteger(parts[3])))>8) return;
   for(int i=0;i<32;i++)
      if(StringFind("0123456789abcdef",StringSubstr(parts[0],i,1))<0) return;
   ENUM_TIMEFRAMES frames[]={PERIOD_M1,PERIOD_M2,PERIOD_M3,PERIOD_M4,PERIOD_M5,PERIOD_M6,
      PERIOD_M10,PERIOD_M12,PERIOD_M15,PERIOD_M20,PERIOD_M30,PERIOD_H1,PERIOD_H2,
      PERIOD_H3,PERIOD_H4,PERIOD_H6,PERIOD_H8,PERIOD_H12,PERIOD_D1,PERIOD_W1,PERIOD_MN1};
   int index=(int)StringToInteger(parts[1]);
   long before=StringToInteger(parts[2]);
   if(index<0 || index>=ArraySize(frames) || before<0 || before>(long)TimeGMT()) return;
   ENUM_TIMEFRAMES tf=frames[index];
   int shift=0;
   if(before>0)
   {
      int anchor=iBarShift(_Symbol,tf,(datetime)(before+offset),true);
      if(anchor<0) return;
      shift=anchor+1;
   }
   int total=Bars(_Symbol,tf);
   if(total<=0){MqlRates warm[];CopyRates(_Symbol,tf,0,2048,warm);return;}
   int limit=(int)MathMin(2048,total-shift);
   string data=limit>0?SeriesJson(tf,offset,shift,limit):"[]";
   if(data=="" || !IsDemo()) return;
   string body="{\"id\":\""+parts[0]+"\",\"symbol\":\""+_Symbol+"\",\"offset\":"+IntegerToString(offset)+
      ",\"more\":"+(total>shift+limit?"true":"false")+",\"rows\":"+data+"}";
   const string tmp="GoldDemoHistory-v1.tmp";
   int handle=FileOpen(tmp,FILE_WRITE|FILE_TXT|FILE_ANSI,0,CP_UTF8);
   if(handle==INVALID_HANDLE) return;
   uint n=FileWriteString(handle,body);
   FileClose(handle);
   if(n==(uint)StringLen(body) && IsDemo() && FileMove(tmp,0,"GoldDemoHistory-v1.json",FILE_REWRITE))
      done=parts[0];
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
   if(!SymbolInfoTick(_Symbol,tick) || tick.bid<=0 || tick.ask<tick.bid) return;
   long offset=(long)MathRound((double)(TimeTradeServer()-TimeGMT())/900.0)*900;
   long utc=tick.time_msc-offset*1000;
   if(MathAbs((double)(utc-(long)TimeGMT()*1000))>3000)
   {
      Status("Waiting for a fresh quote. Check the market session and Mac clock.");
      return;
   }
   HistoryPage(offset);
   if(tick.time_msc<=last_written) return;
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
