using System;
using System.Linq;
using System.Text;
using System.Web.Mvc;
using System.Runtime.Caching;
using System.Security.Cryptography;
using NPOI.OpenXmlFormats.Dml.Diagram;
using System.Diagnostics;

namespace Csharp_MVC_WebSite.CacheTool
{
    public class CachedAttribute : ActionFilterAttribute
    {
        public int DurationSeconds { get; set; } = 300;
        public int SlidingSeconds { get; set; } = 0; // 預設不開啟
        public string Prefix { get; set; } = "cache";

        private static readonly MemoryCache _cache = MemoryCache.Default;
        private readonly bool _enabled;             
        public CachedAttribute() {
#if DEBUG
            _enabled = true;
#else
            _enabled =
                        bool.TryParse(System.Configuration.ConfigurationManager.AppSettings["EnableMemoryCache"], out var result) && result;
            #endif        
        }
        public override void OnActionExecuting(ActionExecutingContext filterContext)
        {
            if (!_enabled) return;

            var key = BuildCacheKey(filterContext);
            if (_cache.Contains(key))
            {
                filterContext.Result = _cache.Get(key) as ActionResult;
            }
        }

        public override void OnActionExecuted(ActionExecutedContext filterContext)
        {
            try 
            {
                if (!_enabled) return;

                var key = BuildCacheKey(filterContext);
                if (!_cache.Contains(key))
                {
                    var policy = new CacheItemPolicy
                    {
                        Priority = CacheItemPriority.Default,                                           
                        RemovedCallback = args =>
                        {
                            Debug.WriteLine($"[Cache Removed] {args.CacheItem.Key} - Reason: {args.RemovedReason}");
                        }
                    };
                    
                    if (SlidingSeconds > 0)
                    {
                        policy.SlidingExpiration = TimeSpan.FromSeconds(SlidingSeconds);
                        policy.AbsoluteExpiration = ObjectCache.InfiniteAbsoluteExpiration;
                    }
                    else 
                    {
                        policy.AbsoluteExpiration = DateTimeOffset.Now.AddSeconds(DurationSeconds);
                        policy.SlidingExpiration = ObjectCache.NoSlidingExpiration;
                    }
                    _cache.Add(key, filterContext.Result, policy);
                    //_cache.Add(key, filterContext.Result, DateTimeOffset.Now.AddSeconds(DurationSeconds));
                }
            } 
            catch (Exception ex) 
            {
                Debug.WriteLine($"[Cache Error]:{ex.Message}");
            }

        }

        protected string BuildCacheKey(ControllerContext context)
        {
            var route = context.RouteData;
            var controller = route.Values["controller"]?.ToString();
            var action = route.Values["action"]?.ToString();
            //因可能包含cookie等變動資料棄用
            //var paramValues = context.HttpContext.Request.Params;             
            //var combined = $"{Prefix}:{controller}:{action}:{string.Join(":", paramValues.AllKeys.Select(k => $"{k}={paramValues[k]}"))}";
            // 僅使用 QueryString 作為快取參數來源
            var query = context.HttpContext.Request.QueryString;
            var parameters = string.Join("&", query.AllKeys.OrderBy(k => k).Select(k => $"{k}={query[k]}"));
            var rawKey = $"{Prefix}:{controller}:{action}:{parameters}";
            using (var sha = SHA256.Create())
            {
                var bytes = Encoding.UTF8.GetBytes(rawKey);
                var hash = sha.ComputeHash(bytes);
                return Prefix + ":" + BitConverter.ToString(hash).Replace("-", "").ToLower();
            }
        }
    }
}