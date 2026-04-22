using Csharp_MVC_WebSite.Service;
using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.Threading;
using System.Web;
using System.Web.Mvc;
using System.Web.Optimization;
using System.Web.Routing;
using Microsoft.AspNet.SignalR;
using Microsoft.Owin.Builder;
using StackExchange.Redis;
using System.Diagnostics;

namespace Csharp_MVC_WebSite
{
    public class MvcApplication : System.Web.HttpApplication
    {
        public static ConnectionMultiplexer RedisConnection;
        public static bool isRedisOn=false;
        protected void Application_Start()
        {
            AreaRegistration.RegisterAllAreas();
            FilterConfig.RegisterGlobalFilters(GlobalFilters.Filters);
            RouteConfig.RegisterRoutes(RouteTable.Routes);
            BundleConfig.RegisterBundles(BundleTable.Bundles);
       
            var _ = DeviceService.StartCheck();
            // �t�mSignalR����
            //RouteTable.Routes.MapRoute(
            //    name: "Default",
            //    url: "{controller}/{action}/{id}",
            //    defaults: new { controller = "Home", action = "Index", id = UrlParameter.Optional }
            //);

            // Long Polling �̪��s���ɶ��A�w�]�� 110 ���C�ɶ���N���s�o�_�s�� (Reconnect Event)
            GlobalHost.Configuration.ConnectionTimeout = TimeSpan.FromSeconds(110);

            // ���h�s�u�̦h���ݮɶ��A�w�]�� 30 ���A�W�L�Ӯɶ��N���_�s�� (Disconnected Event)
            GlobalHost.Configuration.DisconnectTimeout = TimeSpan.FromSeconds(30);

            // �Y���O�ϥ� Long Polling �s�u�ASignalR �N�C�j 10 �� (�w�]) �o�_ keepalive �ʥ]�ӽT�{�s�u���A
            // �o�ӼƭȤ��i�W�L DisconnectTimeout �� 1/3 
            GlobalHost.Configuration.KeepAlive = TimeSpan.FromSeconds(10);
            var startup = new Startup();
            startup.Configuration(new AppBuilder());

            //REDIS�]�m
            try 
            {
                string redisConnectionString = System.Configuration.ConfigurationManager.AppSettings["RedisConnectionString"];
                RedisConnection = ConnectionMultiplexer.Connect(redisConnectionString);
                isRedisOn = true;
                
            }
            catch (Exception ex)
            {
                isRedisOn=false;
                Debug.WriteLine(string.Format($"Redis�A�ȥ��ҥ�:{ex.ToString()}"));
            }

        }

        protected void Session_Start(object sender, EventArgs e) {
            if (Session["enter"] == null) {
                Session["enter"] = true;
            }
            
        }

        //�]�w�h��y��
        protected void Application_AcquireRequestState(Object sender, EventArgs e)
        {
            HttpContext context = HttpContext.Current;
            var languageSession = "en";
            if (context != null && context.Session != null)
            {
                languageSession = context.Session["lang"] != null ? context.Session["lang"].ToString() : "en";
            }
            Thread.CurrentThread.CurrentUICulture = new CultureInfo(languageSession);
            Thread.CurrentThread.CurrentCulture = new CultureInfo(languageSession);
        }
    }
}
