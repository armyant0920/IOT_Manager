using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Linq;
using System.Web;
using System.Web.Http.Controllers;
using System.Web.Mvc;

namespace Csharp_MVC_WebSite.Filter
{
    public class LogActionFilter : ActionFilterAttribute
    {
        private Stopwatch _stopwatch;

        public override void OnActionExecuting(ActionExecutingContext filterContext)
        {
            base.OnActionExecuting(filterContext); // 调用基类方法
            _stopwatch = Stopwatch.StartNew(); // 在操作方法执行前启动计时器
        }

        public override void OnActionExecuted(ActionExecutedContext filterContext)
        {
            _stopwatch.Stop(); // 在操作方法执行后停止计时器
            var actionExecutionTime = _stopwatch.ElapsedMilliseconds;
            filterContext.HttpContext.Response.Headers.Add("X-ActionExecutionTime", actionExecutionTime.ToString() + " ms");
            base.OnActionExecuted(filterContext); // 调用基类方法
        }

        public override void OnResultExecuting(ResultExecutingContext filterContext)
        {
            base.OnResultExecuting(filterContext); // 调用基类方法
            _stopwatch.Restart(); // 在结果执行前重新启动计时器
        }

        public override void OnResultExecuted(ResultExecutedContext filterContext)
        {
            _stopwatch.Stop(); // 在结果执行后停止计时器
            var totalExecutionTime = _stopwatch.ElapsedMilliseconds;
            filterContext.HttpContext.Response.Headers.Add("X-TotalExecutionTime", totalExecutionTime.ToString() + " ms");
            base.OnResultExecuted(filterContext); // 调用基类方法
        }
    }
}