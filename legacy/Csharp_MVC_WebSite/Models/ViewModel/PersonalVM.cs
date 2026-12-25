using Csharp_MVC_WebSite.EF;
using System.Collections.Generic;

namespace Csharp_MVC_WebSite.Models.ViewModel
{
    public class PersonalVM
    {
        public  Csharp_MVC_WebSite.EF.MemberBean Member { get; set; }  
        public List<blog> blogs { get; set; }

        public List<Attendance> attendances { get; set; }


    }
}