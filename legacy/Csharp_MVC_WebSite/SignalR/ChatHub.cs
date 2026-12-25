using Microsoft.AspNet.SignalR;
using Microsoft.AspNet.SignalR.Hubs;
using Newtonsoft.Json;
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Linq;
using System.Threading.Tasks;
using System.Web;

namespace Csharp_MVC_WebSite.SignalR
{

    [HubName("chatHub")]
    public class ChatHub:Hub
    {

        public override Task OnConnected()// 可複寫，OnConnected 事件發生時會觸發
        {
            Trace.WriteLine("ConnectionId: " + Context.ConnectionId);

            // 取出 header , cookie, query string
            var header = Context.Request.Headers;
            var cookies = Context.RequestCookies;
            var q = Context.Request.QueryString;
            Trace.WriteLine("Header: " + JsonConvert.SerializeObject(header));
            Trace.WriteLine("Cookies: " + JsonConvert.SerializeObject(cookies));
            Trace.WriteLine("Query: " + JsonConvert.SerializeObject(q));

            return base.OnConnected();
        } 
        //public override Task OnReconnected() { } // 可複寫，OnReconnected 事件發生時會觸發
        //public override Task OnDisconnected(bool stopCalled) { } // 可複寫，OnDisconnected 事件發生時會觸發
        public void SendMessage(string name, string message)
        {
            // 处理消息发送逻辑
            // 對所有人廣播訊息 
            Clients.All.broadcastMessage(name, message);

        }

    }
}