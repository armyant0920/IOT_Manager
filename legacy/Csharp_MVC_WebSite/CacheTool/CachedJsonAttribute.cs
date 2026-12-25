using System;
using System.Linq;
using System.Text;
using System.Web.Mvc;
using System.Runtime.Caching;
using System.Security.Cryptography;

namespace Csharp_MVC_WebSite.CacheTool
{
    public class CachedJsonAttribute : ActionFilterAttribute
    {
        public int DurationSeconds { get; set; } = 300;
        public string Prefix { get; set; } = "json";

        private static readonly MemoryCache _cache = MemoryCache.Default;
        private static readonly bool _enabled =
            bool.TryParse(System.Configuration.ConfigurationManager.AppSettings["EnableMemoryCache"], out var result) && result;

        public override void OnActionExecuting(ActionExecutingContext filterContext)
        {
            if (!_enabled) return;

            var key = BuildCacheKey(filterContext);
            if (_cache.Contains(key))
            {
                var cachedData = _cache.Get(key);
                filterContext.Result = new JsonResult
                {
                    Data = cachedData,
                    JsonRequestBehavior = JsonRequestBehavior.AllowGet
                };
            }
        }

        public override void OnActionExecuted(ActionExecutedContext filterContext)
        {
            if (!_enabled) { return; }
            var jsonResult= filterContext.Result as JsonResult;
            if (jsonResult == null) return;            
            var key = BuildCacheKey(filterContext);
            if (!_cache.Contains(key))
            {
                _cache.Add(key, jsonResult.Data, DateTimeOffset.Now.AddSeconds(DurationSeconds));
            }
        }

        protected string BuildCacheKey(ControllerContext context)
        {
            var route = context.RouteData;
            var controller = route.Values["controller"]?.ToString();
            var action = route.Values["action"]?.ToString();
            var paramValues = context.HttpContext.Request.Params;

            var combined = $"{Prefix}:{controller}:{action}:{string.Join(":", paramValues.AllKeys.Select(k => $"{k}={paramValues[k]}"))}";

            using (var sha = SHA256.Create())
            {
                var bytes = Encoding.UTF8.GetBytes(combined);
                var hash = sha.ComputeHash(bytes);
                return Prefix + ":" + BitConverter.ToString(hash).Replace("-", "").ToLower();
            }
        }
    }
}