using Csharp_MVC_WebSite.Filter;
using Csharp_MVC_WebSite.Models;
using Microsoft.Ajax.Utilities;
using System;
using System.Collections.Generic;
using System.Linq;
using System.Web;
using System.Web.Mvc;

namespace Csharp_MVC_WebSite.Auth
{

    public class MyAuth:ActionFilterAttribute
    {
        public enum AuthoriztionLevel { 
            Admin,
            Normal
        
        }
        public AuthoriztionLevel AuthLevel { get; set; }


        public override void OnActionExecuting(ActionExecutingContext filterContext)
        {
            if (!isAuthorized()) {
                filterContext.Result = new HttpUnauthorizedResult("You are not authorized to access this resource.");


            }
            base.OnActionExecuting(filterContext);
        }
        public override void OnActionExecuted(ActionExecutedContext filterContext)
        {
            base.OnActionExecuted(filterContext);
        }

        private bool isAuthorized()
        {
            var userSession = HttpContext.Current.Session["member"];
            if (userSession != null) {
                MemberBean user = (MemberBean)userSession;

                switch (AuthLevel) {
                    case AuthoriztionLevel.Admin:
                        if (user.level>=999) {
                            return true;
                        }

                        break;

                    case AuthoriztionLevel.Normal:
                        return true;
        
                }
                
            
            }

            return false;
        }
    }
}

   